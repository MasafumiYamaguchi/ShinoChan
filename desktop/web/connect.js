const config = JSON.parse(document.getElementById('config').textContent);
document.getElementById('again')?.addEventListener('click', () => {
  fetch('/desk/api/Shell/retry', {
    method: 'POST',
    headers: { 'x-desk-key': config.key },
    body: '[]',
  });
});
