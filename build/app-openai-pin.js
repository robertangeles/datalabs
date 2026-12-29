'use strict';
const { publicPin } = require('./qa-openai-gateway');
if (process.argv.length !== 3 || !publicPin(process.argv[2])) process.exitCode = 2;
