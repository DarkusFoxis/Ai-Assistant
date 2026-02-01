import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const logsDir = path.join(__dirname, '../logs');
const screenshotsDir = path.join(__dirname, '../screenshots');

// Создаём папки если не существуют
if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });
if (!fs.existsSync(screenshotsDir)) fs.mkdirSync(screenshotsDir, { recursive: true });

export class Logger {
  static log(type, message, data = null) {
    const timestamp = new Date().toISOString();
    const logMessage = {
      timestamp,
      type,
      message,
      ...(data && { data })
    };

    const logEntry = `[${timestamp}] ${type.toUpperCase()}: ${message}${data ? ' ' + JSON.stringify(data) : ''}\n`;
    
    // Записываем в основной лог
    fs.appendFileSync(
      path.join(logsDir, 'agent.log'),
      logEntry
    );

    // Записываем по типам
    fs.appendFileSync(
      path.join(logsDir, `${type}.log`),
      logEntry
    );

    console.log(logMessage);
  }

  static action(name, details = {}) {
    this.log('action', name, details);
  }

  static request(model, messagesCount, toolsCount = 0) {
    this.log('request', `API call to ${model}`, {
      messages: messagesCount,
      tools: toolsCount
    });
  }

  static response(status, tokenUsage = null) {
    this.log('response', `API response: ${status}`, {
      ...(tokenUsage && { tokens: tokenUsage })
    });
  }

  static error(message, error) {
    this.log('error', message, {
      message: error?.message,
      stack: error?.stack
    });
  }

  static saveScreenshot(buffer) {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `screenshot_${timestamp}.jpg`;
    const filepath = path.join(screenshotsDir, filename);

    fs.writeFileSync(filepath, buffer);
    this.log('screenshot', `Saved screenshot: ${filename}`);
    return filename;
  }
}
