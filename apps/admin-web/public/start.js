// Runs before the application: if the application itself does not arrive, the page would stay empty without a word.
window.addEventListener('error', function (event) {
  const script = event.target, root = document.querySelector('ws-root');
  if (!script || script.tagName !== 'SCRIPT' || !script.src || (root && root.textContent.trim()) || document.getElementById('not-loaded')) return;
  const box = document.createElement('div'), button = document.createElement('button');
  box.id = 'not-loaded';
  box.setAttribute('role', 'alert');
  box.style.cssText = 'max-width:480px;margin:48px auto;padding:24px;font:16px/24px system-ui,sans-serif;color:#0f172a;background:#fff;border:1px solid #e2e8f0;border-radius:10px';
  [['ta', 'பக்கம் முழுமையாக வரவில்லை. இணைய இணைப்பைச் சரிபார்த்து மீண்டும் முயற்சிக்கவும்.'], ['en', 'The page did not load. Check your internet connection and try again.']].forEach(function (text) {
    const line = document.createElement('p');
    line.lang = text[0];
    line.textContent = text[1];
    line.style.cssText = 'margin:0 0 12px';
    box.appendChild(line);
  });
  button.type = 'button';
  button.textContent = 'மீண்டும் முயற்சி · Try again';
  button.style.cssText = 'min-height:44px;padding:0 20px;font:inherit;font-weight:600;color:#fff;background:#0d6e7f;border:0;border-radius:10px';
  button.addEventListener('click', function () { location.reload(); });
  box.appendChild(button);
  document.body.appendChild(box);
}, true);
