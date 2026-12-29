// @vitest-environment jsdom
//
// Regressionstests zu Commit 7b75fa8: Zählung der letzten Antwort im Stufenpfad
// und alte Auto-Weiter-Timer nach „Weiter“, „Zurück“ und Neustart.
// Bedient wird nur die Oberfläche; die Zeit ist simuliert, die Sprachausgabe ersetzt.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('./ttsService.js', () => ({
  default: {
    speak: vi.fn(),
    setLanguage: vi.fn(),
    preloadCommonPhrases: vi.fn(),
  },
}));

import i18n from './i18n.js';
import ttsService from './ttsService.js';
import App from './App.jsx';

const AUTO_NEXT = 1500; // Pause nach ✅/❌ ohne Ansage
const AUTO_NEXT_AFTER_SPEECH = 500; // Pause nach dem Ende der Ansage
const LEVEL = 4; // Stufe 4 hat 10 Aufgaben, 8 richtige sind also genau 80 %
const LEVEL_SIZE = 10;

const wait = (ms) => act(() => vi.advanceTimersByTimeAsync(ms));
const button = (name) => screen.getByRole('button', { name });
const click = (name) => fireEvent.click(button(name));
const input = () => screen.getByPlaceholderText('Deine Antwort...');
const type = (value) => fireEvent.change(input(), { target: { value: String(value) } });
const clickNext = () => click('Wird automatisch geladen...');

const equation = () => screen.getByText(/= \?$/).textContent;

function solve() {
  const [, a, op, b] = equation().match(/(\d+) ([+\-×÷]) (\d+)/);
  const [x, y] = [Number(a), Number(b)];
  return { '+': x + y, '-': x - y, '×': x * y, '÷': x / y }[op];
}

function answer(isCorrect = true) {
  type(isCorrect ? solve() : solve() + 1);
  click('Antwort prüfen');
}

function openLevel(level) {
  click('Level Training (16 Stufen)');
  fireEvent.click(screen.getByText(String(level), { selector: 'span.text-lg' }));
}

// Ohne Ton zeigt die App die Aufgabe als Text an
const muteVoice = () => click('Ton aus');

function expectQuestion(current) {
  expect(screen.getByText(`Aufgabe ${current} von ${LEVEL_SIZE}`)).toBeTruthy();
}

// Aufgabe und angefangene Eingabe müssen das Ablaufen alter Timer überstehen
async function expectUntouchedAfter(ms) {
  type(77);
  const before = equation();
  await wait(ms);
  expect(input().value).toBe('77');
  expect(equation()).toBe(before);
}

const levelPassed = () => screen.queryByText(/Stufe geschafft!/) !== null;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  ttsService.speak.mockReset().mockResolvedValue(undefined);
  ttsService.preloadCommonPhrases.mockReset().mockResolvedValue(undefined);

  localStorage.clear();
  localStorage.setItem('kopfrechnen-progress', JSON.stringify({
    currentLevel: `1-${LEVEL}`,
    completedLevels: [],
    unlockedLevels: ['1-1', `1-${LEVEL}`],
    levelStats: {},
    totalCorrect: 0,
    totalAttempts: 0,
    lastPlayed: null,
  }));
  await i18n.changeLanguage('de');
  render(<App />);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Stufenpfad: Zählung der letzten Antwort', () => {
  // Die falschen Antworten kommen zuerst, die letzte Antwort ist immer richtig.
  async function playLevel(correct, advance) {
    for (let i = 0; i < LEVEL_SIZE; i++) {
      expectQuestion(i + 1);
      answer(i >= LEVEL_SIZE - correct);
      await advance();
    }
  }

  function expectRestarted() {
    expect(levelPassed()).toBe(false);
    expectQuestion(1);
    expect(screen.getByText('Richtig: 0 | Gesamt: 0')).toBeTruthy();
  }

  it('automatisch: 8 von 10 reichen, die letzte Antwort zählt mit', async () => {
    openLevel(LEVEL);
    muteVoice();
    await playLevel(8, () => wait(AUTO_NEXT));
    expect(levelPassed()).toBe(true);
  });

  it('automatisch: 7 von 10 reichen nicht', async () => {
    openLevel(LEVEL);
    muteVoice();
    await playLevel(7, () => wait(AUTO_NEXT));
    expectRestarted();
  });

  it('mit „Weiter“: 7 von 10 reichen nicht, die letzte Antwort zählt nicht doppelt', async () => {
    openLevel(LEVEL);
    muteVoice();
    await playLevel(7, clickNext);
    expectRestarted();
  });

  it('mit „Weiter“: 8 von 10 reichen', async () => {
    openLevel(LEVEL);
    muteVoice();
    await playLevel(8, clickNext);
    expect(levelPassed()).toBe(true);
  });

  it('automatisch nach gesprochenem Feedback: die letzte Antwort zählt mit', async () => {
    enableSpokenFeedback();
    openLevel(LEVEL);
    await playLevel(8, () => wait(AUTO_NEXT_AFTER_SPEECH));
    expect(levelPassed()).toBe(true);
  });
});

describe('Alte Auto-Weiter-Timer', () => {
  it('„Weiter“: der alte Timer löscht die Eingabe der nächsten Aufgabe nicht', async () => {
    openLevel(LEVEL);
    muteVoice();
    answer();
    clickNext();
    expectQuestion(2);
    await expectUntouchedAfter(AUTO_NEXT);
    expectQuestion(2);
  });

  it('„Weiter“: der alte Timer verkürzt das nächste Feedback nicht, der neue läuft normal', async () => {
    openLevel(LEVEL);
    muteVoice();
    answer();
    await wait(1000);
    clickNext();
    answer();

    await wait(AUTO_NEXT - 1); // der Timer von Aufgabe 1 wäre längst abgelaufen
    expect(screen.queryByText('✅')).not.toBeNull();
    expectQuestion(2);

    await wait(1);
    expect(screen.queryByText('✅')).toBeNull();
    expectQuestion(3);
  });

  it('„Zurück“ nach der letzten Antwort: die Stufe wird nicht nachträglich abgeschlossen', async () => {
    openLevel(LEVEL);
    muteVoice();
    for (let i = 0; i < LEVEL_SIZE; i++) {
      answer();
      if (i < LEVEL_SIZE - 1) await wait(AUTO_NEXT);
    }
    click('Zurück');
    await wait(AUTO_NEXT);

    click('Freies Üben');
    expect(levelPassed()).toBe(false);
    expect(equation()).toMatch(/= \?$/);
  });

  it('„Zurück“ und Stufe neu starten: es bleibt bei Aufgabe 1', async () => {
    openLevel(LEVEL);
    muteVoice();
    answer();
    click('Zurück');
    openLevel(LEVEL);
    await expectUntouchedAfter(AUTO_NEXT);
    expectQuestion(1);
  });

  it('„Zurück“ und Freies Üben neu starten: die neue Aufgabe bleibt stehen', async () => {
    click('Freies Üben');
    muteVoice();
    answer();
    click('Zurück');
    click('Freies Üben');
    await expectUntouchedAfter(AUTO_NEXT);
  });

  it('„Zurück“ und Quiz neu starten: es bleibt bei Frage 1', async () => {
    click('Quiz (10 Fragen)');
    muteVoice();
    answer();
    click('Zurück');
    click('Quiz (10 Fragen)');
    await expectUntouchedAfter(AUTO_NEXT);
    expect(screen.getByText('Quiz: Frage 1/10')).toBeTruthy();
  });

  it('Neustart nach nicht geschaffter Stufe: der alte Timer startet nicht noch einmal neu', async () => {
    openLevel(LEVEL);
    muteVoice();
    for (let i = 0; i < LEVEL_SIZE; i++) {
      answer(false);
      clickNext();
    }
    expectQuestion(1);
    await expectUntouchedAfter(AUTO_NEXT);
    expectQuestion(1);
  });

  it('nächste Stufe gestartet: der alte Timer zeigt „Stufe geschafft“ nicht erneut', async () => {
    openLevel(LEVEL);
    muteVoice();
    for (let i = 0; i < LEVEL_SIZE; i++) {
      answer();
      clickNext();
    }
    expect(levelPassed()).toBe(true);
    click('Nächste Stufe starten');
    await wait(AUTO_NEXT);
    expect(levelPassed()).toBe(false);
    expect(screen.getByText(`Stufe ${LEVEL + 1}`)).toBeTruthy();
  });

  it('„Zurück“ während der Ansage: ihr spätes Ende schaltet die neue Runde nicht weiter', async () => {
    enableSpokenFeedback();
    openLevel(LEVEL);
    await wait(300); // Aufgabe wurde vorgelesen

    let endSpeech;
    ttsService.speak.mockImplementationOnce(() => new Promise((resolve) => { endSpeech = resolve; }));
    answer();
    expect(endSpeech).toBeTypeOf('function');

    click('Zurück');
    openLevel(LEVEL);
    endSpeech();
    await expectUntouchedAfter(AUTO_NEXT_AFTER_SPEECH);
    expectQuestion(1);
  });
});

describe('Stufe 16: Verdoppeln und Halbieren', () => {
  const SENTENCES = {
    de: ['Das Doppelte von', 'Die Hälfte von'],
    en: ['Double', 'Half of'],
    es: ['El doble de', 'La mitad de'],
    fr: ['Le double de', 'La moitié de'],
    it: ['Il doppio di', 'La metà di'],
    pl: ['Podwojona liczba', 'Połowa liczby'],
    pt: ['O dobro de', 'A metade de'],
    uk: ['Подвоєне число', 'Половина числа'],
  };
  const sentence = () => document.querySelector('.problem-display').textContent;

  // Mit geschaffter Stufe 15 neu laden; ohne Mischen kommt erst 1–10, dann 20–2
  beforeEach(() => {
    cleanup();
    vi.spyOn(Math, 'random').mockReturnValue(0.999);
    localStorage.setItem('kopfrechnen-progress', JSON.stringify({
      currentLevel: '1-15',
      completedLevels: ['1-15'],
      unlockedLevels: ['1-1', '1-15'],
      levelStats: {},
      totalCorrect: 0,
      totalAttempts: 0,
      lastPlayed: null,
    }));
    render(<App />);
  });

  it('mit Ton wird der Satz vorgelesen und wie in allen Stufen nicht angezeigt', async () => {
    openLevel(16);
    await wait(300);
    expect(ttsService.speak).toHaveBeenLastCalledWith('Das Doppelte von 1');
    expect(sentence()).toBe('Kopfrechnen');
  });

  it('ohne Ton werden alle 20 Sätze angezeigt, die Antworten stimmen, danach folgt keine Stufe', async () => {
    openLevel(16);
    muteVoice();
    const shown = [];
    for (let i = 0; i < 20; i++) {
      shown.push(sentence());
      const number = Number(sentence().match(/\d+$/)[0]);
      type(sentence().startsWith('Das Doppelte') ? number * 2 : number / 2);
      click('Antwort prüfen');
      expect(screen.queryByText('✅')).not.toBeNull();
      clickNext();
    }
    expect(shown).toEqual([
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `Das Doppelte von ${n}`),
      ...[20, 18, 16, 14, 12, 10, 8, 6, 4, 2].map((n) => `Die Hälfte von ${n}`),
    ]);
    expect(levelPassed()).toBe(true);
    expect(screen.queryByRole('button', { name: 'Nächste Stufe starten' })).toBeNull();
  });

  it.each(Object.entries(SENTENCES))('%s: beide Sätze werden vorgelesen und angezeigt', async (lang, [double, half]) => {
    openLevel(16);
    muteVoice();
    await act(() => i18n.changeLanguage(lang));
    const readAloud = async () => {
      click(i18n.t('buttons.unmuteVoice')); // Einschalten liest die Aufgabe vor
      await wait(0);
      expect(ttsService.speak).toHaveBeenLastCalledWith(expected);
      click(i18n.t('buttons.muteVoice'));
      expect(sentence()).toBe(expected);
    };
    let expected = `${double} 1`;
    await readAloud();
    for (let i = 0; i < 10; i++) {
      fireEvent.change(screen.getByPlaceholderText(i18n.t('problem.placeholder')), { target: { value: '1' } });
      click(i18n.t('buttons.check'));
      click(i18n.t('buttons.autoLoading'));
    }
    expected = `${half} 20`;
    await readAloud();
  });
});

// Feedback mit Text und Ansage; die Aufgabe bleibt trotz Ton lesbar
function enableSpokenFeedback() {
  click('Einstellungen');
  toggleSetting('Verbales Feedback');
  toggleSetting('Kopfrechnen-Modus');
  fireEvent.keyDown(document, { key: 'Escape' });
}

function toggleSetting(label) {
  fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(label) }));
}
