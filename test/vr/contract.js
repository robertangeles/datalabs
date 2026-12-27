'use strict';
// The pinned run contract. coverage.json only says required/absent per profile; it cannot add or remove a
// scenario, shot or viewport. Changing this file changes what the gate demands: review it like the gate itself.
// gated: the runner has a presence probe, so a profile may declare the scenario absent. Others are always required.
const s = (id, shots = [], gated = false) => ({ id, shots, gated });
module.exports = {
  PROFILES: ['main', 'preview', 'demo'],
  // The single-app demo has Assistant but not the separate Paste SQL prototype.
  forProfile(profile) {
    if (profile !== 'demo') return this;
    const paste = ['home-import', 'import-error-recovery', 'relate-undo-paste-sql', 'undo-chain'];
    return { ...this, SCENARIOS: this.SCENARIOS.filter(s => !paste.includes(s.id)) };
  },
  spec(profile) {
    return profile === 'demo' ? this.forProfile(profile).SCENARIOS.map(s => ({ ...s, demo: 'required' })) : require('./coverage.json');
  },
  VIEWPORTS: ['1280x800', '1920x1080'],
  SCENARIOS: [
    s('launch', ['01-launch']),
    s('exchange-import-menu', ['02-exchange-import-menu']),
    s('home-import', ['03-home-import-menu', '04-import-review', '05-imported'], true),
    s('table-layout', ['06-table-layout']),
    s('canvas-drag-zoom-undo', ['06b-drag-zoom']),
    s('help', ['07-help']),
    s('assistant-discovery', ['08-assistant-setup-entry'], true),
    s('provider-setup-cancel', ['09-disclosure', '10-provider-saved'], true),
    s('ask-preview', ['11-ask-preview', '12-ask-answer'], true),
    s('proposal-reject', ['13-proposal-review'], true),
    s('proposal-accept-undo', ['14-proposal-accepted', '15-proposal-undone'], true),
    s('exclusions', ['16-excluded-name-refused'], true),
    s('history-reset', [], true),
    s('provider-error-retry', [], true),
    s('resource-limit', [], true),
    s('hostile-proposal', [], true),
    s('audit-failure', [], true),
    s('local-unreachable', [], true),
    s('exclusion-controls', [], true),
    s('canvas-relate-redo'),
    s('import-error-recovery', [], true),
    s('relate-undo-paste-sql', [], true),
    s('undo-chain', [], true),
    s('ribbon-clipping'),
    s('relaunch-persistence'),
    s('no-errors-no-network'),
  ],
};
