import axios from 'axios';
import { SystemController } from '../tools/system-controller.js';
import { Logger } from '../tools/logger.js';
import { MemoryDB } from '../tools/memory-db.js';

export class NvidiaAgentAdvanced {
  constructor(config) {
    this.apiKey = config.nvidiaApiKey;
    this.model = config.model || 'mistralai/ministral-14b-instruct-2512';
    this.enableVision = config.enableVision !== false;
    this.baseURL = 'https://integrate.api.nvidia.com/v1';
    this.systemController = new SystemController(config.security || {});
    this.availableApps = []; //Кэш доступных приложений.
    Logger.log('init', `NvidiaAgentAdvanced initialized with model: ${this.model}, vision: ${this.enableVision}`);

    //Определяем доступные инструменты.
    this.tools = [
      {
        type: 'function',
        function: {
          name: 'list_available_apps',
          description: 'Get list of available application shortcuts from the apps folder. Use this to see what apps can be launched.',
          parameters: { type: 'object', properties: {} }
        }
      },
      {
        type: 'function',
        function: {
          name: 'launch_app',
          description: 'Launch an application by its name from the apps folder. First use list_available_apps to see available applications.',
          parameters: {
            type: 'object',
            properties: {
              app_name: { type: 'string', description: 'Name of the application to launch (from list_available_apps)' }
            },
            required: ['app_name']
          }
        }
      },
      {
        type: 'function',
        function: {
          name: 'take_screenshot',
          description: 'Capture current screen state',
          parameters: { type: 'object', properties: {} }
        }
      },
      {
        type: 'function',
        function: {
          name: 'list_processes',
          description: 'Get list of running processes',
          parameters: { type: 'object', properties: {} }
        }
      },
      {
        type: 'function',
        function: {
          name: 'kill_process',
          description: 'Terminate a process by name',
          parameters: {
            type: 'object',
            properties: {
              process_name: { type: 'string', description: 'Name of process to kill' }
            },
            required: ['process_name']
          }
        }
      },
      {
        type: 'function',
        function: {
          name: 'move_mouse',
          description: 'Move mouse cursor to coordinates',
          parameters: {
            type: 'object',
            properties: {
              x: { type: 'number', description: 'X coordinate' },
              y: { type: 'number', description: 'Y coordinate' }
            },
            required: ['x', 'y']
          }
        }
      },
      {
        type: 'function',
        function: {
          name: 'click',
          description: 'Perform mouse click',
          parameters: {
            type: 'object',
            properties: {
              button: { type: 'string', enum: ['left', 'right', 'middle'] }
            }
          }
        }
      },
      {
        type: 'function',
        function: {
          name: 'type_text',
          description: 'Type text on keyboard',
          parameters: {
            type: 'object',
            properties: {
              text: { type: 'string', description: 'Text to type' }
            },
            required: ['text']
          }
        }
      },
      {
        type: 'function',
        function: {
          name: 'open_browser',
          description: 'Open URL in default browser',
          parameters: {
            type: 'object',
            properties: {
              url: { type: 'string', description: 'URL to open' }
            },
            required: ['url']
          }
        }
      },
      {
        type: 'function',
        function: {
          name: 'save_to_memory',
          description: 'Сохрани важную информацию в постоянную память. Используй когда нужно запомнить то, что считаешь важным. Память ограничена 50 записями, старые автоматически удаляются.',
          parameters: {
            type: 'object',
            properties: {
              entry: { type: 'string', description: 'Информация для сохранения в память' }
            },
            required: ['entry']
          }
        }
      },
      {
        type: 'function',
        function: {
          name: 'update_memory_entry',
          description: 'Обнови существующую запись в памяти по её номеру. Номера записей можно увидеть в памяти в формате [номер].',
          parameters: {
            type: 'object',
            properties: {
              entry_number: { type: 'integer', description: 'Номер записи для обновления (1-50)' },
              new_content: { type: 'string', description: 'Новое содержимое записи' }
            },
            required: ['entry_number', 'new_content']
          }
        }
      }
    ];
  }

  //Загрузить список доступных приложений при инициализации.
  async loadAvailableApps() {
    try {
      const appsData = await this.systemController.listAvailableApps();
      this.availableApps = appsData.apps;
      Logger.log('init', `Loaded ${this.availableApps.length} available apps`);
      return appsData;
    } catch (err) {
      Logger.error('loadAvailableApps', err);
      this.availableApps = [];
    }
  }

  async executeToolCall(toolName, args) {
    Logger.action('tool_call', { tool: toolName, args });
    try {
      switch(toolName) {
        case 'list_available_apps':
          const appsData = await this.systemController.listAvailableApps();
          this.availableApps = appsData.apps;//Обновляем кэш.
          return appsData;

        case 'launch_app':
          return await this.systemController.launchApp(args.app_name);

        case 'take_screenshot':
          await this.systemController.takeScreenshot();
          return { status: 'success', message: 'Screenshot captured and saved successfully' };

        case 'list_processes':
          return await this.systemController.listProcesses();

        case 'kill_process':
          return await this.systemController.killProcess(args.process_name);

        case 'move_mouse':
          return await this.systemController.moveMouse(args.x, args.y);

        case 'click':
          return await this.systemController.click(args.button);

        case 'type_text':
          return await this.systemController.type(args.text);

        case 'open_browser':
          return await this.systemController.openBrowser(args.url);

        case 'save_to_memory':
          return await MemoryDB.saveEvent('diary_entry', args.entry, {
            importance: 'high',
            savedBy: 'agent'
          });

        case 'update_memory_entry':
          return await MemoryDB.updateEntry(args.entry_number, args.new_content);

        default:
          throw new Error(`Unknown tool: ${toolName}`);
      }
    } catch (err) {
      Logger.error(`tool_call_${toolName}`, err);
      throw err;
    }
  }

  async chat(messages, includeScreenshot = false) {
    //ВСЕГДА загружаем память перед запросом.
    const memoryContext = await MemoryDB.getAllMemoryForContext();
    //Добавляем информацию о доступных приложениях.
    let appsContext = '';
    if (this.availableApps.length > 0) {
      const appNames = this.availableApps.map(a => a.name).join(', ');
      appsContext = `\n\nДоступные приложения для запуска: ${appNames}`;
    }
    //Добавляем память в системный промпт.
    const memoryMessage = {
      role: 'system',
      content: memoryContext + appsContext + '\n\nЭто ваша постоянная память и доступные приложения. Используйте память для принятия решений и запоминания важной информации. Вы можете сохранять новые записи через save_to_memory или обновлять существующие через update_memory_entry.'
    };
    //Вставляем память после системного промпта.
    if (messages.length > 0 && messages[0].role === 'system') {
      messages.splice(1, 0, memoryMessage);
    } else {
      messages.unshift(memoryMessage);
    }
    //Если нужен скриншот И включена поддержка изображений.
    if (includeScreenshot && this.enableVision) {
      try {
        const screenshotBase64 = await this.systemController.takeScreenshot();
        messages.push({
          role: 'user',
          content: [
            {
              type: 'text',
              text: 'Here is a screenshot of my current screen. Please analyze it and describe what you see.'
            },
            {
              type: 'image_url',
              image_url: {
                url: `data:image/jpeg;base64,${screenshotBase64}`
              }
            }
          ]
        });
      } catch (err) {
        Logger.error('screenshot_capture', err);
        messages.push({
          role: 'user',
          content: 'Failed to capture screenshot, but you can use the take_screenshot tool to try again.'
        });
      }
    } else if (includeScreenshot && !this.enableVision) {
      messages.push({
        role: 'user',
        content: 'Vision mode is disabled. Use take_screenshot tool to save screenshot to disk.'
      });
    }
    let response = await this.callAPI(messages);
    //Обработка tool calls.
    while (response.tool_calls && response.tool_calls.length > 0) {
      const cleanResponse = {
        role: response.role,
        content: response.content,
        tool_calls: response.tool_calls
      };
      messages.push(cleanResponse);
      for (const toolCall of response.tool_calls) {
        const result = await this.executeToolCall(
          toolCall.function.name,
          JSON.parse(toolCall.function.arguments)
        );
        messages.push({
          role: 'tool',
          tool_call_id: toolCall.id,
          content: JSON.stringify(result)
        });
      }
      response = await this.callAPI(messages);
    }
    return response;
  }

  async callAPI(messages) {
    const payload = {
      model: this.model,
      messages: messages,
      max_tokens: 4096,
      temperature: 0.5
    };
    payload.tools = this.tools;
    Logger.request(this.model, messages.length, this.tools.length);
    try {
      const response = await axios.post(
        `${this.baseURL}/chat/completions`,
        payload,
        {
          headers: {
            'Authorization': `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json'
          }
        }
      );
      const message = response.data.choices[0].message;
      Logger.response('success', {
        tokens: response.data.usage?.total_tokens,
        hasToolCalls: !!message.tool_calls?.length
      });
      return message;
    } catch (err) {
      Logger.error('API_call', err);
      throw err;
    }
  }
}