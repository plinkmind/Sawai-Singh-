/*!
 * PlinkMind chat widget
 * Paste on any website, just before </body>:
 *   <script src="https://YOUR-APP.netlify.app/widget.js" defer></script>
 * Optional attributes: data-color="#6d28d9"  data-label="Chat with us"
 * data-org="…" says which organisation the chat belongs to (copy the code from Website widget).
 * Open from your own buttons:  onclick="PlinkMindChat.open('I want to book a demo')"
 */
(function () {
  if (window.__plinkmindWidget) return;
  window.__plinkmindWidget = true;

  var script = document.currentScript;
  var base = (script && script.getAttribute('data-app')) || (script ? new URL(script.src).origin : '');
  var color = (script && script.getAttribute('data-color')) || '#6d28d9';
  var label = (script && script.getAttribute('data-label')) || 'Chat with us';
  var org = (script && script.getAttribute('data-org')) || '';

  var css =
    '#pm-chat-btn{position:fixed;right:20px;bottom:20px;z-index:2147483000;display:flex;align-items:center;gap:8px;' +
    'padding:12px 18px;border:0;border-radius:999px;background:' + color + ';color:#fff;font:600 14px/1 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;' +
    'box-shadow:0 8px 24px rgba(0,0,0,.2);cursor:pointer;transition:transform .15s}' +
    '#pm-chat-btn:hover{transform:translateY(-2px)}' +
    '#pm-chat-btn svg{width:20px;height:20px}' +
    '#pm-chat-frame{position:fixed;right:20px;bottom:84px;z-index:2147483000;width:380px;height:600px;max-height:calc(100vh - 110px);' +
    'border:0;border-radius:16px;box-shadow:0 16px 48px rgba(0,0,0,.25);background:#fff;display:none}' +
    '#pm-chat-frame.open{display:block}' +
    '@media (max-width:480px){#pm-chat-frame{right:0;bottom:0;width:100vw;height:100%;max-height:100%;border-radius:0}' +
    '#pm-chat-frame.open + #pm-chat-btn{display:none}}';

  var style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  var frame = document.createElement('iframe');
  frame.id = 'pm-chat-frame';
  frame.title = 'PlinkMind chat';
  frame.setAttribute('allow', 'clipboard-write');

  var btn = document.createElement('button');
  btn.id = 'pm-chat-btn';
  btn.type = 'button';
  btn.setAttribute('aria-label', label);
  btn.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg><span></span>';
  btn.querySelector('span').textContent = label;

  var loaded = false, ready = false, pending = null;
  function toggle(open, startText) {
    var isOpen = typeof open === 'boolean' ? open : !frame.classList.contains('open');
    if (isOpen && !loaded) {
      frame.src = base + '/chat?embed=1' + (org ? '&org=' + encodeURIComponent(org) : '') + '&page=' + encodeURIComponent(location.href) +
        (startText ? '&start=' + encodeURIComponent(startText) : '');
      loaded = true;
      startText = null;
    }
    frame.classList.toggle('open', isOpen);
    if (startText) {
      if (ready) frame.contentWindow.postMessage({ type: 'plinkmind-chat-send', text: startText }, base);
      else pending = startText;
    }
  }

  btn.addEventListener('click', function () { toggle(); });
  window.addEventListener('message', function (e) {
    if (e.origin !== base || !e.data) return;
    if (e.data.type === 'plinkmind-chat-close') toggle(false);
    if (e.data.type === 'plinkmind-chat-ready') {
      ready = true;
      if (pending) { frame.contentWindow.postMessage({ type: 'plinkmind-chat-send', text: pending }, base); pending = null; }
    }
  });

  // For buttons on your pages:  PlinkMindChat.open()  or  PlinkMindChat.open('I want to book a demo')
  window.PlinkMindChat = {
    open: function (message) { toggle(true, typeof message === 'string' ? message : null); },
    close: function () { toggle(false); },
  };

  document.body.appendChild(frame);
  document.body.appendChild(btn);
})();
