import type { Program } from './author';

// A deliberately unrelated schema for the offline compiler/transport tests.
export const example: Program = {
  columns: ['Room', 'Units', 'Hours'],
  groupBy: [],
  instructions: 'Extract room and quarter-hour units.',
  questions: [],
  build:
    'if(!input.room || !Number.isInteger(input.units) || input.units<1) throw Error("missing");return [[input.room,input.units,input.units/4]];',
  decode: 'return {pattern:0,serial:1,input:{room:rows[0][0],units:rows[0][1]}}',
  validate: 'return rows.length===1 && rows[0][2]===rows[0][1]/4',
  scenarios: [
    {
      name: 'Usage',
      when: 'Room use',
      inputJson: '{"room":"North","units":7}',
      expectedJson: '[["North",7,1.75]]',
      invalidJson: '{"room":"East"}',
    },
  ],
};
export const simple: Program = {
  ...example,
  columns: ['Vendor', 'Amount'],
  instructions: 'Extract the named vendor and amount as strings.',
  build: 'if(!input.vendor||!input.amount)throw Error("missing");return [[input.vendor,input.amount]]',
  validate: 'return rows.length===1&&rows[0].length===2',
  decode: 'return {pattern:0,serial:1,input:{vendor:rows[0][0],amount:rows[0][1]}}',
  scenarios: [
    {
      name: 'Entry',
      when: 'New item',
      inputJson: '{"vendor":"North","amount":"7"}',
      expectedJson: '[["North","7"]]',
      invalidJson: '{}',
    },
  ],
};
