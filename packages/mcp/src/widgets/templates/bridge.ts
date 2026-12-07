/**
 * Source of the widgets' `lilyBridge(render)`, which gets a widget its tool
 * result and sends its follow-up prompts in any host.
 *
 * The widgets are served as `text/html;profile=mcp-app`, so a host that
 * follows the MCP Apps spec (2026-01-26) sends nothing until the widget
 * sends `ui/initialize` and then `ui/notifications/initialized`. The bridge
 * runs that handshake, renders the `structuredContent` of
 * `ui/notifications/tool-result`, and takes the host theme from the
 * `hostContext`, and answers the host's `ping` and `ui/resource-teardown`.
 * It also reads ChatGPT's `window.openai.toolOutput`, which
 * ChatGPT may fill without the handshake, and `render` draws only once.
 * `followUp` uses `window.openai.sendFollowUpMessage` where ChatGPT offers
 * it and the spec's `ui/message` elsewhere.
 */
export const bridgeFunction = `function lilyBridge(render) {
      var nextId = 1;
      var initId = null;

      function post(message) {
        if (window.parent !== window) window.parent.postMessage(message, '*');
      }

      function request(method, params) {
        var id = nextId++;
        post({ jsonrpc: '2.0', id: id, method: method, params: params });
        return id;
      }

      function applyTheme(theme) {
        if (theme === 'dark' || theme === 'light') {
          document.documentElement.classList.toggle('dark', theme === 'dark');
          document.documentElement.classList.toggle('light', theme === 'light');
        }
      }

      function readOpenAI() {
        if (window.openai && window.openai.toolOutput) render(window.openai.toolOutput);
      }

      window.addEventListener('message', function(e) {
        if (e.source !== window.parent) return;
        var msg = e.data;
        if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return;
        if (msg.id === initId && msg.result) {
          applyTheme(msg.result.hostContext && msg.result.hostContext.theme);
          post({ jsonrpc: '2.0', method: 'ui/notifications/initialized' });
          return;
        }
        if ((msg.method === 'ui/resource-teardown' || msg.method === 'ping') && msg.id != null) {
          post({ jsonrpc: '2.0', id: msg.id, result: {} });
        } else if (msg.method === 'ui/notifications/tool-result' && msg.params && msg.params.structuredContent) {
          render(msg.params.structuredContent);
        } else if (msg.method === 'ui/notifications/host-context-changed' && msg.params) {
          applyTheme(msg.params.theme);
        }
      });

      window.addEventListener('openai:set_globals', readOpenAI);
      initId = request('ui/initialize', {
        appInfo: { name: 'lily-widget', version: '1.0.0' },
        appCapabilities: {},
        protocolVersion: '2026-01-26'
      });
      readOpenAI();
      var polls = 0;
      var poll = setInterval(function() {
        polls++;
        readOpenAI();
        if (polls >= 50) clearInterval(poll);
      }, 100);

      return {
        followUp: function(prompt) {
          if (window.openai && window.openai.sendFollowUpMessage) {
            window.openai.sendFollowUpMessage({ prompt: prompt });
            return;
          }
          request('ui/message', { role: 'user', content: [{ type: 'text', text: prompt }] });
        }
      };
    }`
