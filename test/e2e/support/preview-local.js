// Inspect the default projection without a Send gesture or provider traffic.
module.exports = page => page.evaluate(() => api.ai.preview({
  docId: curDoc.id, model: aiView(M), provider: 'local', mode: 'ask',
  modelName: document.querySelector('#ai-compose-local').value,
  question: document.querySelector('#ai-compose-question').value,
}));
