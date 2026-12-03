import { describe, it, expect } from 'vitest';
import { decodeLiveAction } from '../server/liveAction.js';

// The seven VC values below are the owner's hand-labelled captures
// (Hapoel Tel Aviv v Hapoel Haifa).
describe('decodeLiveAction', () => {
  it.each([
    ['21002', 'away', 'possession'],
    ['21007', 'away', 'back_line_restart'],
    ['11004', 'home', 'corner'],
    ['11000', 'home', 'dangerous_attack'],
    ['11234', 'home', 'offside'],
    ['21001', 'away', 'attack'],
    ['21000', 'away', 'dangerous_attack'],
  ])('%s -> %s %s', (vc, side, kind) => {
    expect(decodeLiveAction(vc)).toMatchObject({ side, kind });
  });

  it('decodes 1025 as an injury (Dëmtim), with or without a team digit', () => {
    expect(decodeLiveAction('1025')).toEqual({ side: null, kind: 'injury', label: 'Dëmtim' });
    expect(decodeLiveAction('11025')).toMatchObject({ side: 'home', kind: 'injury' });
    expect(decodeLiveAction('21025')).toMatchObject({ side: 'away', kind: 'injury' });
  });

  it('decodes 1008 as a penalty awarded (Marseille v Levski: goal at 28:08, miss at 51)', () => {
    expect(decodeLiveAction('11008')).toMatchObject({ side: 'home', kind: 'penalty', label: 'Penallti' });
    expect(decodeLiveAction('21008')).toMatchObject({ side: 'away', kind: 'penalty' });
    expect(decodeLiveAction('1008')).toEqual({ side: null, kind: 'penalty', label: 'Penallti' });
  });
  it('decodes 1023 as a penalty (Ghana v Somalia, missed penalty at minute 14), with or without a team digit', () => {
    expect(decodeLiveAction('1023')).toEqual({ side: null, kind: 'penalty', label: 'Penallti' });
    expect(decodeLiveAction('11023')).toMatchObject({ side: 'home', kind: 'penalty' });
    expect(decodeLiveAction('21023')).toMatchObject({ side: 'away', kind: 'penalty' });
  });

  it('returns null for unknown or malformed codes (never guesses)', () => {
    expect(decodeLiveAction('21099')).toBeNull();
    expect(decodeLiveAction('11010')).toEqual({ side: 'home', kind: 'free_kick', label: 'Gjuajtje e lirë' });
    expect(decodeLiveAction('21003')).toEqual({ side: 'away', kind: 'goal', label: 'Gol' });
    expect(decodeLiveAction('21098')).toBeNull();
    expect(decodeLiveAction('')).toBeNull();
    expect(decodeLiveAction(undefined)).toBeNull();
    expect(decodeLiveAction('abc')).toBeNull();
    expect(decodeLiveAction('31000')).toBeNull();
  });
});

describe('decodeLiveAction half time', () => {
  // Capture labelled "pushim" (end of first half) by the owner: Odd 2 v Viking 2, T=2700, SC=2-1.
  it('decodes VC=1015 as the half-time break with no side', () => {
    expect(decodeLiveAction('1015')).toEqual({ side: null, kind: 'half_time', label: 'Pushim' });
  });

  it('never attributes the break to a team, even if a team digit is present', () => {
    expect(decodeLiveAction('11015')).toMatchObject({ side: null, kind: 'half_time' });
    expect(decodeLiveAction('21015')).toMatchObject({ side: null, kind: 'half_time' });
  });
});

describe('decodeLiveAction 4-digit codes', () => {
  it('decodes VC=1007 (rivene fundore) with an unknown side', () => {
    expect(decodeLiveAction('1007')).toMatchObject({ side: null, kind: 'back_line_restart' });
    expect(decodeLiveAction('1999')).toBeNull();
  });
});

describe('VC 1333 (Juventus v Sassuolo 3.12: around a penalty, the board stayed open)', () => {
  it('has a neutral label and its own kind: never "Penallti"', () => {
    expect(decodeLiveAction('11333')).toMatchObject({ side: 'home', kind: 'review', label: 'Kontroll' });
    expect(decodeLiveAction('21333')).toMatchObject({ side: 'away', kind: 'review' });
    expect(decodeLiveAction('11333').kind).not.toBe('penalty'); // so no PENALTY event is ever logged from it
  });
  it('1008 / 1023 are unchanged', () => {
    expect(decodeLiveAction('11008')).toMatchObject({ kind: 'penalty' });
    expect(decodeLiveAction('11023')).toMatchObject({ kind: 'penalty' });
  });
});
