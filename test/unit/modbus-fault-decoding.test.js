/**
 * Aurora II fault decoding: registers 0x0002–0x0009 and readable descriptions from the bit names.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const {
  decodeFaults,
  describeFault,
} = require('../../.homeybuild/lib/modbus/protocol/adlar-modbus-registers');

test('decodeFaults reads the three global fault registers', () => {
  assert.deepStrictEqual(decodeFaults(0x0001, 0x8000, 0x0002), [
    'F1.WRONG_PHASE', 'F2.LOW_WATER_FLOW', 'F3.EXPANSION_BOARD_COMM',
  ]);
});

test('decodeFaults also reads the system 1 compressor and drive registers', () => {
  assert.deepStrictEqual(decodeFaults(0, 0, 0, 0x0001, 0x0010, 0x0001, 0x0004, 0x0002), [
    'SYS1_F1.HIGH_PRESSURE_SWITCH',
    'SYS1_F2.COMP_DRIVE_BOARD_COMM',
    'SYS1_D1.IPM_OVERCURRENT',
    'SYS1_D2.PIM_OVERHEAT',
    'SYS1_D3.COMPRESSOR_MISSING_PHASE',
  ]);
});

test('decodeFaults without system 1 values reports only the global registers', () => {
  assert.deepStrictEqual(decodeFaults(0, 0, 0), []);
  assert.deepStrictEqual(decodeFaults(0x0002, 0, 0), ['F1.LACK_OF_PHASE']);
});

test('describeFault turns the bit name into readable text', () => {
  assert.strictEqual(describeFault('F1.WRONG_PHASE'), 'Wrong phase');
  assert.strictEqual(describeFault('SYS1_D1.IPM_OVERCURRENT'), 'IPM overcurrent');
  assert.strictEqual(describeFault('SYS1_D2.AC_INPUT_OVERCURRENT'), 'AC input overcurrent');
  assert.strictEqual(describeFault('F3.PLATE_HX_TEMP'), 'Plate HX temp');
});
