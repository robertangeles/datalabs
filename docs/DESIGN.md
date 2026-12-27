---
version: alpha
name: Archos DataLabs
colors:
  primary: "#1c1c1c"
  canvas: "#f7f4ed"
  surface: "#fcfbf8"
  muted: "#5f5f5d"
  border: "#e4e0d4"
typography:
  body:
    fontFamily: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
rounded:
  control: 6px
  dialog: 12px
components:
  primary-button:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    rounded: "{rounded.control}"
---

## Overview

Keep the modelling workspace quiet: warm cream surfaces, charcoal text and
thin borders. Use the existing tokens in [`theme.css`](../theme.css), not a
parallel palette. [`app.css`](../app.css) owns layout.

## Typography

Use the system sans-serif stack for controls and monospace for SQL. Keep
scripts selectable and scrollable in the SQL pane.

## Layout

Follow the existing ribbon, explorer, diagram and inspector arrangement.
Keep object edits in the relevant existing editor or wizard.

AI settings live in **Options > AI Assistant**, as sub-tabs in this order:
Assistant, MCP Server, Shared with your AI client, Model Personality (only once it
works). They have no ribbon buttons; Ctrl+K keeps the commands. Opening or leaving a
sub-tab turns nothing on.

## Components

Match the native dialogs and labelled tab lists in [`index.html`](../index.html).
Use the filled primary button for confirmation and retain the visible keyboard
focus treatment. [Screenshots in the README](../README.md#features) show the
existing patterns in context.

**Assistant pane.** Docked right, collapses to a labelled tab. One primary action. No mode pickers.
Addresses, ports, byte counts and JSON stay under Details or Advanced. Never show pre-send and sent wording together.
The latest advice offers the next step in the conversation. A button that writes a message never overwrites the draft in the box.
