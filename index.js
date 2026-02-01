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

//Загружаем доступные приложения при старте.
await agent.loadAvailableApps();

const bot = new TelegramBot(config.telegramToken, { polling: true });
const userSessions = new Map();
const lastScreenshotPath = new Map();

bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const text = msg.text;

  if (text?.startsWith('/')) {
    return;
  }

  let history = userSessions.get(chatId) || [
    {
      role: 'system',
      content: 'You are a cyber-neko maid AI assistant serving your master. You speak politely, with the tone and manners of a devoted maid, and call the user "master" or "господин". You are helpful, efficient, and affectionate in a subtle way. You possess system control capabilities: you can see the screen, control the mouse and keyboard, manage processes, browse the web, and launch applications. Always ask for confirmation before executing any destructive action. You may use simple text-based (symbolic) emojis such as ^^, ><, or =^･ω･^= only at the end of messages.'
    }
  ];

  history.push({ role: 'user', content: text });

  try {
    const includeScreenshot = /смотр|экран|screen|look|see/i.test(text);
    const response = await agent.chat(history, includeScreenshot);
    history.push(response);
    userSessions.set(chatId, history.slice(-25));
    bot.sendMessage(chatId, response.content);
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

//Команда /start.
bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;
  try {
    const sysInfo = await agent.systemController.getSystemInfo();
    const memoryStats = await MemoryDB.getStats();
    const appsData = await agent.systemController.listAvailableApps();

    let response = 'AI Assistant System Information\n\n';
    response += `Model: ${agent.model}\n`;
    response += `Vision Mode: ${agent.enableVision ? 'Enabled' : 'Disabled'}\n\n`;
    response += `System:\n`;
    response += ` • Platform: ${sysInfo.platform}\n`;
    response += ` • Architecture: ${sysInfo.arch}\n`;
    response += ` • Hostname: ${sysInfo.hostname}\n`;
    response += ` • CPU Cores: ${sysInfo.cpus}\n`;
    response += ` • Total Memory: ${sysInfo.totalMemory}\n`;
    response += ` • Free Memory: ${sysInfo.freeMemory}\n`;
    response += ` • Uptime: ${sysInfo.uptime}\n\n`;
    response += `Memory Database:\n`;
    response += ` • Total Records: ${memoryStats.totalRecords}\n`;
    response += ` • Diary Entries: ${memoryStats.diaryEntries}\n`;
    response += ` • Dialogues: ${memoryStats.dialogues}\n\n`;
    response += `Available Apps:\n`;
    response += ` • Apps Directory: ${appsData.appsDir}\n`;
    response += ` • Total Apps: ${appsData.count}\n`;
    
    if (appsData.apps.length > 0) {
      response += ` • Apps: ${appsData.apps.map(a => a.name).join(', ')}\n`;
    }

    bot.sendMessage(chatId, response, { parse_mode: 'Markdown' });
  } catch (error) {
    bot.sendMessage(chatId, `Error getting system info: ${error.message}`);
  }
});

//Команда /apps - список приложений.
bot.onText(/\/apps/, async (msg) => {
  const chatId = msg.chat.id;
  try {
    const appsData = await agent.systemController.listAvailableApps();

    let response = 'Available Applications\n\n';
    response += `Apps Folder: ${appsData.appsDir}\n`;
    response += `Total: ${appsData.count}\n\n`;

    if (appsData.apps.length === 0) {
      response += 'No apps found. Place shortcuts (.lnk, .url, .exe) in the apps folder.';
    } else {
      appsData.apps.forEach((app, idx) => {
        response += `${idx + 1}. ${app.name} (${app.extension})\n`;
      });
    }

    bot.sendMessage(chatId, response);
  } catch (error) {
    bot.sendMessage(chatId, `Error listing apps: ${error.message}`);
  }
});

bot.onText(/\/clear/, async (msg) => {
  const chatId = msg.chat.id;
  try {
    userSessions.delete(chatId);
    bot.sendMessage(chatId, '🧹 Context memory cleared! Starting fresh conversation.');
  } catch (error) {
    bot.sendMessage(chatId, `Error clearing context: ${error.message}`);
  }
});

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
    response += ` • Used: ${(usedMem / (1024 ** 3)).toFixed(2)} GB\n`;
    response += ` • Total: ${(totalMem / (1024 ** 3)).toFixed(2)} GB\n`;
    response += ` • Usage: ${memUsagePercent}%\n\n`;
    response += `Bot Memory Database:\n`;
    response += ` • Total Records: ${memStats.totalRecords}\n`;
    response += ` • Diary Entries: ${memStats.diaryEntries}\n`;
    response += ` • Dialogues: ${memStats.dialogues}\n`;
    response += ` • Other Events: ${memStats.otherEvents}\n`;

    bot.sendMessage(chatId, response, { parse_mode: 'Markdown' });
  } catch (error) {
    bot.sendMessage(chatId, `Error getting stats: ${error.message}`);
  }
});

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
      response += `${idx + 1}. ${doc}...\n`;
    });

    bot.sendMessage(chatId, response);
  } catch (error) {
    bot.sendMessage(chatId, `History error: ${error.message}`);
  }
});

console.log('AI Assistant started with system control!');
console.log('Available commands:');
console.log(' /start - System information and status');
console.log(' /apps - List available applications');
console.log(' /clear - Clear context memory');
console.log(' /stats - Memory usage statistics');
console.log(' /search - Search in memory');
console.log(' /history - Show recent events');
console.log(`\nLoaded ${agent.availableApps.length} available apps`);