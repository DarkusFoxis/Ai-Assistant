// src/tools/system-controller.js
import { exec, spawn } from 'child_process';
import { promisify } from 'util';
import screenshot from 'screenshot-desktop';
import robot from 'robotjs';
import pkg from 'keysender';
import ps from 'ps-node';
import os from 'os';
import { Logger } from './logger.js';

const execAsync = promisify(exec);
const { Hardware, GlobalHotkey } = pkg;

export class SystemController {
  constructor(config = {}) {
    this.allowedProcesses = config.allowedProcesses || ["VKApp.exe"]; // Whitelist процессов из конфига
    Logger.log('init', 'SystemController initialized');
  }

  // Получить информацию о системе
  async getSystemInfo() {
    try {
      const info = {
        platform: os.platform(),
        arch: os.arch(),
        hostname: os.hostname(),
        cpus: os.cpus().length,
        totalMemory: (os.totalmem() / (1024 ** 3)).toFixed(2) + ' GB',
        freeMemory: (os.freemem() / (1024 ** 3)).toFixed(2) + ' GB',
        uptime: Math.floor(os.uptime() / 3600) + ' hours'
      };
      return info;
    } catch (err) {
      Logger.error('getSystemInfo', err);
      throw err;
    }
  }

  // 1. Управление процессами
  async listProcesses() {
    return new Promise((resolve, reject) => {
      ps.lookup({}, (err, resultList) => {
        if (err) {
          Logger.error('listProcesses', err);
          reject(err);
        }
        const processes = resultList.map(p => ({
          pid: p.pid,
          name: p.command,
          cpu: p.cpu,
          memory: p.memory
        }));
        Logger.action('list_processes', { count: processes.length });
        resolve(processes);
      });
    });
  }

  async killProcess(processName) {
    if (!this.allowedProcesses.includes(processName)) {
      const error = `Process ${processName} not in whitelist`;
      Logger.action('kill_process_blocked', { process: processName });
      throw new Error(error);
    }

    return new Promise((resolve, reject) => {
      exec(`tasklist /FI "IMAGENAME eq ${processName}" /NH`, (err, stdout) => {
        if (err) {
          Logger.error('killProcess - tasklist', err);
          return reject(err);
        }

        const lines = stdout.split('\r\n').filter(line => line.trim() !== '');
        // Если процесс не найден - это не ошибка, просто возвращаем инфо
        if (lines.length === 0 || lines[0].includes('INFO: No tasks')) {
          Logger.action('kill_process_not_found', { process: processName });
          return resolve(`Process ${processName} is not running (already terminated or never started)`);
        }

        const pids = [];
        lines.forEach(line => {
          const parts = line.trim().split(/\s+/);
          if (parts.length >= 2) {
            const pid = parseInt(parts[1], 10);
            if (!isNaN(pid)) {
              pids.push(pid);
            }
          }
        });

        if (pids.length === 0) {
          return resolve(`Process ${processName} found but no valid PIDs extracted`);
        }

        let killed = 0;
        let errors = [];

        pids.forEach(pid => {
          exec(`taskkill /PID ${pid} /F`, (killErr) => {
            if (killErr) {
              Logger.error(`killProcess PID ${pid}`, killErr);
              errors.push(`PID ${pid}: ${killErr.message}`);
            } else {
              Logger.action('kill_process', { process: processName, pid });
              killed++;
            }

            if (killed + errors.length === pids.length) {
              if (killed > 0) {
                resolve(`Successfully killed ${killed} instance(s) of ${processName}`);
              } else {
                resolve(`Failed to kill ${processName}: ${errors.join(', ')}`);
              }
            }
          });
        });
      });
    });
  }

  // 2. Скриншоты для vision
  async takeScreenshot() {
    try {
      const imgBuffer = await screenshot({ format: 'jpg', quality: 0.7 });
      Logger.saveScreenshot(imgBuffer);
      return imgBuffer.toString('base64');
    } catch (err) {
      Logger.error('takeScreenshot', err);
      throw err;
    }
  }

  // 3. Управление мышью и клавиатурой
  async moveMouse(x, y) {
    robot.moveMouse(x, y);
    Logger.action('move_mouse', { x, y });
    return { x, y, message: 'Mouse moved' };
  }

  async click(button = 'left') {
    robot.mouseClick(button);
    Logger.action('click', { button });
    return { message: `${button} click executed` };
  }

  async type(text) {
    try {
      const clipboard = await import('clipboardy');
      await clipboard.default.write(text);
      await new Promise(resolve => setTimeout(resolve, 100));
      const hardware = new Hardware();
      hardware.keyboard.sendKey(['ctrl', 'v'], 10);
      await new Promise(resolve => setTimeout(resolve, 100));
      return { message: `Typed: ${text}` };
    } catch (err) {
      Logger.error('clipboard_type', err);
      throw err;
    }
  }

  async pressKey(key, modifier = null) {
    if (modifier) {
      robot.keyTap(key, modifier);
    } else {
      robot.keyTap(key);
    }
    Logger.action('press_key', { key, modifier });
    return { message: `Pressed: ${modifier ? modifier + '+' : ''}${key}` };
  }

  // 4. Управление браузером - открытие в браузере по умолчанию
  async openBrowser(url) {
    try {
      let command;
      const platform = os.platform();

      if (platform === 'win32') {
        command = `start ${url}`;
      } else if (platform === 'darwin') {
        command = `open ${url}`;
      } else {
        command = `xdg-open ${url}`;
      }

      await execAsync(command);
      Logger.action('open_browser', { url });
      return { message: `Opened ${url} in default browser` };
    } catch (err) {
      Logger.error('openBrowser', err);
      throw err;
    }
  }

  async browserExecute(action, params) {
    try {
      if (!this.browserInstance) {
        throw new Error('Browser not opened');
      }

      const { page } = this.browserInstance;

      switch(action) {
        case 'click':
          await page.click(params.selector);
          break;
        case 'type':
          await page.type(params.selector, params.text);
          break;
        case 'screenshot':
          return await page.screenshot({ encoding: 'base64' });
        case 'evaluate':
          return await page.evaluate(params.script);
        default:
          throw new Error(`Unknown action: ${action}`);
      }

      Logger.action('browser_execute', { action, selector: params.selector });
      return { message: `Executed ${action}` };
    } catch (err) {
      Logger.error('browserExecute', err);
      throw err;
    }
  }

  // 5. Выполнение команд (с ограничениями)
  async executeCommand(command) {
    // Белый список команд для безопасности
    const allowedCommands = ['ls', 'pwd', 'date', 'whoami'];
    const baseCommand = command.split(' ')[0];

    if (!allowedCommands.includes(baseCommand)) {
      throw new Error(`Command ${baseCommand} not allowed`);
    }

    const { stdout, stderr } = await execAsync(command);
    return { stdout, stderr };
  }
}
