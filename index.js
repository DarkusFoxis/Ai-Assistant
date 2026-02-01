import { NvidiaAgentAdvanced } from './agent/nvidia-agent-advanced.js';
import TelegramBot from 'node-telegram-bot-api';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { MemoryDB } from './tools/memory-db.js';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync('./config/config.json', 'utf8'));

const agent = new NvidiaAgentAdvanced(config);

//Инициализируем память.
await MemoryDB.init();

const bot = new TelegramBot(config.telegramToken, { polling: true });
const userSessions = new Map();
const lastScreenshotPath = new Map(); //Отслеживаем последние скриншоты для отправки.

bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const text = msg.text;

  //Проверяем команды.
  if (text?.startsWith('/')) {
    return; //Пропускаем команды, тг сам сделает за меня.
  }

  //Получаем или создаём сессию секса.
  let history = userSessions.get(chatId) || [
    {
      role: 'system',
      content: 'Это системник.'
    }
  ];

  history.push({ role: 'user', content: text });

  try {
    //Автоматически добавляем скриншот если пользователь просит "посмотреть". Но это тестовая хуйня, и сейчас не актуальна.
    const includeScreenshot = /смотр|экран|screen|look|see/i.test(text);
    const response = await agent.chat(history, includeScreenshot);

    history.push(response);
    userSessions.set(chatId, history.slice(-25)); //Храним последние 25 сообщений. Контекст позваляет.

    //Отправляем ответ.
    bot.sendMessage(chatId, response.content);

    //Если был скриншот, отправляем его в Telegram.
    if (includeScreenshot && config.enableVision) {
      const screenshotsDir = path.join(__dirname, 'screenshots');
      const files = fs.readdirSync(screenshotsDir).sort().reverse();
      if (files.length > 0) {
        const latestScreenshot = path.join(screenshotsDir, files[0]);
        bot.sendPhoto(chatId, latestScreenshot, {
          caption: 'Current screen'
        });
      }
    }
  } catch (error) {
    bot.sendMessage(chatId, `Error: ${error.message}`);
    console.error(error);
  }
});

//Команда /start - информация о системе.
bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;
  try {
    const sysInfo = await agent.systemController.getSystemInfo();
    const memoryStats = await MemoryDB.getStats();

    let response = 'AI Assistant System Information\n\n';
    response += `Model: ${agent.model}\n`;
    response += `Vision Mode: ${agent.enableVision ? 'Enabled' : 'Disabled'}\n\n`;

    response += `System:\n`;
    response += `  • Platform: ${sysInfo.platform}\n`;
    response += `  • Architecture: ${sysInfo.arch}\n`;
    response += `  • Hostname: ${sysInfo.hostname}\n`;
    response += `  • CPU Cores: ${sysInfo.cpus}\n`;
    response += `  • Total Memory: ${sysInfo.totalMemory}\n`;
    response += `  • Free Memory: ${sysInfo.freeMemory}\n`;
    response += `  • Uptime: ${sysInfo.uptime}\n\n`;

    response += `Memory Database:\n`;
    response += `  • Total Records: ${memoryStats.totalRecords}\n`;
    response += `  • Diary Entries: ${memoryStats.diaryEntries}\n`;
    response += `  • Dialogues: ${memoryStats.dialogues}\n`;

    bot.sendMessage(chatId, response, { parse_mode: 'Markdown' });
  } catch (error) {
    bot.sendMessage(chatId, `Error getting system info: ${error.message}`);
  }
});

//Команда /clear - очистить контекстную память (историю сессии).
bot.onText(/\/clear/, async (msg) => {
  const chatId = msg.chat.id;
  try {
    userSessions.delete(chatId);
    bot.sendMessage(chatId, 'Context memory cleared! Starting fresh conversation.');
  } catch (error) {
    bot.sendMessage(chatId, `Error clearing context: ${error.message}`);
  }
});

//Команда /stats - статистика памяти.
bot.onText(/\/stats/, async (msg) => {
  const chatId = msg.chat.id;
  try {
    const memStats = await MemoryDB.getStats();
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const memUsagePercent = ((usedMem / totalMem) * 100).toFixed(2);

    let response = 'Memory Statistics\n\n';
    response += `System Memory:\n`;
    response += `  • Used: ${(usedMem / (1024 ** 3)).toFixed(2)} GB\n`;
    response += `  • Total: ${(totalMem / (1024 ** 3)).toFixed(2)} GB\n`;
    response += `  • Usage: ${memUsagePercent}%\n\n`;

    response += `Bot Memory Database:\n`;
    response += `  • Total Records: ${memStats.totalRecords}\n`;
    response += `  • Diary Entries: ${memStats.diaryEntries}\n`;
    response += `  • Dialogues: ${memStats.dialogues}\n`;
    response += `  • Other Events: ${memStats.otherEvents}\n`;

    bot.sendMessage(chatId, response, { parse_mode: 'Markdown' });
  } catch (error) {
    bot.sendMessage(chatId, `Error getting stats: ${error.message}`);
  }
});

//Команда для поиска в памяти (на всякий случай).
bot.onText(/\/search (.+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const query = match[1];
  try {
    const results = await MemoryDB.search(query, 5);
    if (!results.documents[0] || results.documents[0].length === 0) {
      bot.sendMessage(chatId, 'No memories found for that query.');
      return;
    }

    let response = 'Found memories:\n\n';
    results.documents[0].forEach((doc, idx) => {
      const meta = results.metadatas[0][idx];
      response += `${idx + 1}. [${meta.type}] ${doc.substring(0, 100)}...\n`;
    });
    bot.sendMessage(chatId, response);
  } catch (error) {
    bot.sendMessage(chatId, `Search error: ${error.message}`);
  }
});

//Команда для просмотра истории.
bot.onText(/\/history/, async (msg) => {
  const chatId = msg.chat.id;
  try {
    const allEvents = await MemoryDB.getAllEvents(10);
    if (!allEvents.documents || allEvents.documents.length === 0) {
      bot.sendMessage(chatId, 'No history available.');
      return;
    }

    let response = 'Recent history:\n\n';
    allEvents.documents.forEach((doc, idx) => {
      const meta = allEvents.metadatas[idx];
      response += `${idx + 1}. ${doc.substring(0, 80)}...\n`;
    });
    bot.sendMessage(chatId, response);
  } catch (error) {
    bot.sendMessage(chatId, `History error: ${error.message}`);
  }
});

//Забей, это так. для теста.
console.log('AI Assistant started with system control!');
console.log('Available commands:');
console.log('/start - System information and status');
console.log('/clear - Clear context memory');
console.log('/stats - Memory usage statistics');
console.log('/search <query> - Search in memory');
console.log('/history - Show recent events');
