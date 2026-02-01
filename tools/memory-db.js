import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Logger } from './logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const memoryDir = path.join(__dirname, '../memory');
const memoryFile = path.join(memoryDir, 'diary.json');
const MAX_DIARY_ENTRIES = 50;

// Инициализация памяти
function ensureMemoryDir() {
  if (!fs.existsSync(memoryDir)) {
    fs.mkdirSync(memoryDir, { recursive: true });
  }
}

function loadMemory() {
  ensureMemoryDir();
  if (!fs.existsSync(memoryFile)) {
    return { events: [] };
  }
  try {
    return JSON.parse(fs.readFileSync(memoryFile, 'utf-8'));
  } catch (err) {
    Logger.error('loadMemory', err);
    return { events: [] };
  }
}

function saveMemory(data) {
  try {
    fs.writeFileSync(memoryFile, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err) {
    Logger.error('saveMemory', err);
  }
}

export class MemoryDB {
  static async init() {
    ensureMemoryDir();
    Logger.log('memory', 'Memory DB initialized');
  }

  // Получить всю память для передачи в нейросеть
  static async getAllMemoryForContext() {
    try {
      const memory = loadMemory();
      if (memory.events.length === 0) {
        return 'Память пуста. Записей нет.';
      }
      
      let contextText = `Ваша постоянная память (${memory.events.length}/${MAX_DIARY_ENTRIES} записей):\n\n`;
      memory.events.forEach((event, idx) => {
        contextText += `[${idx + 1}] ${event.content}\n`;
      });
      
      return contextText;
    } catch (err) {
      Logger.error('getAllMemoryForContext', err);
      return 'Ошибка загрузки памяти.';
    }
  }

  // Получить статистику памяти
  static async getStats() {
    try {
      const memory = loadMemory();
      const stats = {
        totalRecords: memory.events.length,
        diaryEntries: memory.events.filter(e => e.type === 'diary_entry').length,
        dialogues: memory.events.filter(e => e.type === 'dialogue').length,
        otherEvents: memory.events.filter(e => e.type !== 'diary_entry' && e.type !== 'dialogue').length
      };
      return stats;
    } catch (err) {
      Logger.error('getStats', err);
      return { totalRecords: 0, diaryEntries: 0, dialogues: 0, otherEvents: 0 };
    }
  }

  // Сохранить событие в памяти
  static async saveEvent(eventType, content, metadata = {}) {
    try {
      const memory = loadMemory();
      const timestamp = new Date().toISOString();
      const id = `${eventType}_${Date.now()}`;
      
      memory.events.push({
        id,
        type: eventType,
        content,
        timestamp,
        metadata
      });

      // Ограничиваем до MAX_DIARY_ENTRIES записей, удаляя самые старые
      if (memory.events.length > MAX_DIARY_ENTRIES) {
        const removed = memory.events.length - MAX_DIARY_ENTRIES;
        memory.events = memory.events.slice(-MAX_DIARY_ENTRIES);
        Logger.log('memory', `Cleaned ${removed} old entries (limit ${MAX_DIARY_ENTRIES})`);
      }

      saveMemory(memory);
      Logger.log('memory', `Event saved: ${eventType}`, { id, content });
      return { success: true, id, message: `Запись сохранена с номером ${memory.events.length}` };
    } catch (err) {
      Logger.error('saveEvent', err);
      throw err;
    }
  }

  // Обновить запись по номеру
  static async updateEntry(entryNumber, newContent) {
    try {
      const memory = loadMemory();
      const index = entryNumber - 1; // Номер начинается с 1, индекс с 0
      
      if (index < 0 || index >= memory.events.length) {
        return { 
          success: false, 
          message: `Запись с номером ${entryNumber} не найдена. Всего записей: ${memory.events.length}` 
        };
      }

      const oldContent = memory.events[index].content;
      memory.events[index].content = newContent;
      memory.events[index].timestamp = new Date().toISOString();
      memory.events[index].metadata.updated = true;

      saveMemory(memory);
      Logger.log('memory', `Entry ${entryNumber} updated`, { oldContent, newContent });
      
      return { 
        success: true, 
        message: `Запись ${entryNumber} успешно обновлена`,
        oldContent,
        newContent
      };
    } catch (err) {
      Logger.error('updateEntry', err);
      throw err;
    }
  }

  // Поиск в памяти
  static async search(query, limit = 5) {
    try {
      const memory = loadMemory();
      const results = memory.events
        .filter(event => 
          event.content.toLowerCase().includes(query.toLowerCase()) ||
          event.type.toLowerCase().includes(query.toLowerCase())
        )
        .slice(-limit)
        .reverse();

      Logger.log('memory', `Search query: "${query}"`, { results: results.length });
      
      return {
        documents: [results.map(e => e.content)],
        metadatas: [results.map(e => ({
          type: e.type,
          timestamp: e.timestamp
        }))],
        ids: [results.map(e => e.id)]
      };
    } catch (err) {
      Logger.error('search', err);
      throw err;
    }
  }

  // Получить всю историю
  static async getAllEvents(limit = 100) {
    try {
      const memory = loadMemory();
      const events = memory.events.slice(-limit).reverse();
      
      return {
        documents: events.map(e => e.content),
        metadatas: events.map(e => ({
          type: e.type,
          timestamp: e.timestamp
        })),
        ids: events.map(e => e.id)
      };
    } catch (err) {
      Logger.error('getAllEvents', err);
      throw err;
    }
  }

  // Сохранить диалог
  static async saveDialogue(userId, userMessage, assistantMessage, context = {}) {
    try {
      const memory = loadMemory();
      const timestamp = new Date().toISOString();
      const id = `dialogue_${userId}_${Date.now()}`;
      
      memory.events.push({
        id,
        type: 'dialogue',
        content: `User: ${userMessage}\nAssistant: ${assistantMessage}`,
        timestamp,
        metadata: {
          userId,
          userMessage: userMessage.substring(0, 200),
          assistantMessage: assistantMessage.substring(0, 200),
          ...context
        }
      });

      saveMemory(memory);
      Logger.log('memory', `Dialogue saved for user ${userId}`, { id });
      return id;
    } catch (err) {
      Logger.error('saveDialogue', err);
      throw err;
    }
  }

  // Получить контекст пользователя
  static async getUserContext(userId, limit = 10) {
    try {
      const memory = loadMemory();
      const results = memory.events
        .filter(e => e.metadata?.userId === userId)
        .slice(-limit)
        .reverse();

      return {
        documents: results.map(e => e.content),
        metadatas: results.map(e => e.metadata),
        ids: results.map(e => e.id)
      };
    } catch (err) {
      Logger.error('getUserContext', err);
      throw err;
    }
  }

  // Очистить старые события (старше N дней)
  static async cleanOldEvents(daysOld = 30) {
    try {
      const memory = loadMemory();
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - daysOld);
      
      const initialCount = memory.events.length;
      memory.events = memory.events.filter(event => {
        return new Date(event.timestamp) > cutoffDate;
      });

      saveMemory(memory);
      const deleted = initialCount - memory.events.length;
      Logger.log('memory', `Cleaned ${deleted} old events`);
      return deleted;
    } catch (err) {
      Logger.error('cleanOldEvents', err);
      throw err;
    }
  }
}