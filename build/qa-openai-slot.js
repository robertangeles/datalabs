'use strict';
// Trusted app side only. Never pass the session bus or keyring into the QA namespace.
const fs = require('node:fs');
const path = require('node:path');
const { publicPin } = require('./qa-openai-gateway');
const { createBroker } = require('../ai-install-broker');
const [socket, qaPin] = process.argv.slice(2);
if (process.argv.length !== 4 || !publicPin(qaPin) || !path.isAbsolute(socket) || !process.env.DBUS_SESSION_BUS_ADDRESS) process.exit(2);
const dir = path.dirname(socket), info = fs.statSync(dir);
if (fs.realpathSync(dir) !== dir || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o700) process.exit(2);
process.umask(0o077);
createBroker({ qaPin }).serve(socket).catch(() => process.exit(1));
