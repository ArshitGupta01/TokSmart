// Copy buttons for the desktop website. Each button copies the command beside it.
(() => {
  'use strict';
  document.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-copy]');
    if (!button) return;
    const command = button.parentElement.querySelector('code');
    let hint = button.parentElement.nextElementSibling;
    while (hint && !hint.classList.contains('copy-hint')) hint = hint.nextElementSibling;
    try {
      await navigator.clipboard.writeText(command.textContent.trim());
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(command);
      selection?.removeAllRanges();
      selection?.addRange(range);
      if (hint) hint.textContent = 'Command selected. Copy it with your keyboard.';
      return;
    }
    button.textContent = 'Copied';
    if (hint) hint.textContent = 'Copied. Paste it into your terminal.';
    if (button.hasAttribute('data-starts-server'))
      document.dispatchEvent(new Event('toksmart:launch-copied'));
    setTimeout(() => {
      button.textContent = 'Copy';
    }, 2000);
  });
})();
