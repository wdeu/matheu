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
  click('Level Training (15 Stufen)');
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
