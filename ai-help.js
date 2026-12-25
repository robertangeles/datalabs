// AI Assistant Help articles, in help.js's shape. Dormant: no page loads it; wiring adds them to HELP with the assistant.
const AI_HELP = [
  { id: 'ai-setup', cat: 'ai', level: 'Beginner', title: 'AI Assistant: set up a provider', summary: 'Choose Local or Hosted. The assistant starts off.',
    body: [['p', 'Choose **Local** (a model server on this computer, no API key) or **Hosted** (a provider over the internet, which needs an API key; this step does not ask for it). Read the data terms, then choose **Continue**. Confirm with **Turn on**, then **Accept** the provider’s terms. **Cancel** on the terms screen changes nothing.'],
      ['warn', 'If you choose **Turn on** and then decline the terms, the assistant stays on but the terms are not accepted.'],
      ['p', 'While the assistant is on, setup also lets you save or remove a key (a saved key is never shown again) and set the port of the Local server. **Clear log** asks before it removes the AI log.'],
      ['p', 'Setup makes no connection and does not test the provider. Accepted terms do not mean the provider or server works.']],
    see: ['ai-scope', 'ai-trouble'] },
  { id: 'ai-scope', cat: 'ai', level: 'Beginner', title: 'AI Assistant: what it sends', summary: 'Data scope, exclusions and local servers.',
    body: [['p', 'By default the assistant sends your question and the model structure in scope, excluding restricted classifications. It does not extract database rows or sample values, saved credentials, governance or security records, or local paths and connection details.'],
      ['warn', 'Never type or paste secrets into a question. Share a model only if you have the right to, including a client’s model.'],
      ['p', '**Local:** DataLabs sends requests only to the server on this computer. That local server may log them or forward them elsewhere. Check its settings. **Hosted:** requests go to the provider you choose, under its data terms. Archos receives nothing.']],
    see: ['ai-setup', 'ai-trouble'] },
  { id: 'ai-chat', cat: 'ai', level: 'Beginner', title: 'AI Assistant: ask a question', summary: 'Preview the exact request, then send or cancel.',
    body: [['p', 'In Help, choose **Ask AI Assistant**. Pick a provider whose terms you accepted, type its model name and your question, then choose **Preview**. You see the exact request. Nothing is sent until you choose **Send**. **Cancel** or closing the window drops it.'],
      ['p', 'Cancelling after **Send** stops the wait, but the provider may already have the request. If what may be sent changes, the conversation restarts and earlier turns are no longer sent. Closing DataLabs forgets every conversation.']],
    see: ['ai-scope', 'ai-trouble'] },
  { id: 'ai-trouble', cat: 'ai', level: 'Beginner', title: 'AI Assistant: setup problems', summary: 'What the setup messages mean.',
    body: [['list', ['**AI Assistant was not turned on.** The confirmation was declined or the setting could not be saved. Start again.',
      '**The data terms were not accepted.** Start setup again and choose **Accept** only if you agree.',
      '**The data terms for this provider are not available.** Choose another provider.']]],
    see: ['ai-setup', 'ai-scope'] },
];
if (typeof module !== 'undefined') module.exports = AI_HELP;
