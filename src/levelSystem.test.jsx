// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18n from './i18n.js';
import levelData from './levelData.json';
import LevelSelector from './LevelSelector.jsx';
import LevelSystem from './levelSystem.js';

const STORAGE_KEY = 'kopfrechnen-progress';
const ids = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `1-${from + i}`);
const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY));

function saveProgress(completedLevels, unlockedLevels, currentLevel = '1-1') {
  const progress = {
    currentLevel,
    completedLevels,
    unlockedLevels,
    levelStats: { '1-15': { correct: 9, total: 10, completed: true } },
    totalCorrect: 9,
    totalAttempts: 10,
    lastPlayed: null,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  return progress;
}

function createSystem(extraLevels = {}) {
  const system = new LevelSystem();
  for (const [id, problems] of Object.entries(extraLevels)) {
    system.levels[id] = { id, level: Number(id.split('-')[1]), problems, unlockCode: '000' };
  }
  return system;
}

function renderSelector(system) {
  const onLevelSelect = vi.fn();
  const { container } = render(
    <LevelSelector levelSystem={system} onLevelSelect={onLevelSelect} onBack={() => {}} />
  );
  const shown = [...container.querySelectorAll('span.text-lg')].map((el) => Number(el.textContent));
  return { onLevelSelect, shown };
}

beforeEach(async () => {
  localStorage.clear();
  await i18n.changeLanguage('de');
});

afterEach(cleanup);

describe('Stufe 2 ohne negative Aufgabe', () => {
  it('enthält 1-2 nicht mehr, die übrigen 21 Aufgaben bleiben', () => {
    expect(levelData['1-2'].problems).not.toContain('1-2');
    expect(levelData['1-2'].problems).toHaveLength(21);
  });

  it('keine Stufe enthält ein negatives Ergebnis, auch die gemischten nicht', () => {
    const negative = Object.values(new LevelSystem().levels).flatMap((level) =>
      level.problems
        .filter((problem) => !/^(double|half):\d+$/.test(problem))
        .filter((problem) => {
          const [, a, op, b] = problem.match(/^(\d+)([+-])(\d+)$/);
          return op === '-' && Number(a) < Number(b);
        })
        .map((problem) => `${level.id}: ${problem}`)
    );
    expect(negative).toEqual([]);
  });
});

describe('Stufe 16 in der Auswahl', () => {
  it('die echten Daten zeigen alle 16 Stufen', () => {
    expect(renderSelector(new LevelSystem()).shown).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
  });

  it('nach Stufe 15 wird Stufe 16 freigeschaltet', () => {
    expect(new LevelSystem().completeLevel('1-15').nextLevelUnlocked).toBe('1-16');
  });
});

// Mit künstlichen Daten: leere Stufen werden per createSystem vorgegeben
describe('Leere Stufen', () => {
  it('die Auswahl zeigt genau die Stufen mit Aufgaben', () => {
    const system = createSystem({ '1-16': [], '1-17': ['1+1'], '1-18': [], '1-19': ['2+2'] });
    expect(renderSelector(system).shown).toEqual([...Array.from({ length: 15 }, (_, i) => i + 1), 17, 19]);
  });

  it('eine Stufe erscheint, sobald sie Aufgaben hat', () => {
    expect(renderSelector(createSystem({ '1-16': ['1+1'] })).shown).toContain(16);
  });

  it('folgt nach Stufe 15 nichts mehr, wird keine nächste Stufe angeboten', () => {
    const system = createSystem({ '1-16': [] });
    expect(system.completeLevel('1-15').nextLevelUnlocked).toBeNull();
    expect(saved().unlockedLevels).not.toContain('1-16');
  });

  it('nach Stufe 15 wird die leere Stufe übersprungen und 17 freigeschaltet', () => {
    const system = createSystem({ '1-16': [], '1-17': ['1+1'] });
    expect(system.isLevelUnlocked('1-17')).toBe(false);
    expect(system.completeLevel('1-15').nextLevelUnlocked).toBe('1-17');
    expect(saved().unlockedLevels).toContain('1-17');
  });

  it('alter Spielstand mit geschaffter Stufe 15: Stufe 17 ist anklickbar', () => {
    saveProgress(ids(1, 15), ids(1, 16));
    const { onLevelSelect } = renderSelector(createSystem({ '1-16': [], '1-17': ['1+1'] }));
    fireEvent.click(screen.getByText('17', { selector: 'span.text-lg' }));
    expect(onLevelSelect).toHaveBeenCalledWith('1-17');
  });

  it('gespeicherter Fortschritt bleibt vollständig erhalten', () => {
    const before = saveProgress(ids(1, 16), ids(1, 16), '1-16');
    const system = createSystem({ '1-16': [] });
    renderSelector(system);
    expect(saved()).toEqual(before);

    system.recordAnswer('1-1', true);
    expect(saved()).toEqual({
      ...before,
      levelStats: { ...before.levelStats, '1-1': { correct: 1, total: 1, completed: false } },
      totalCorrect: 10,
      totalAttempts: 11,
    });
  });

  it('die Übersicht zählt nur sichtbare Stufen', () => {
    saveProgress(ids(1, 16), ids(1, 16));
    expect(createSystem({ '1-16': [] }).getOverallProgress()).toMatchObject({
      completedLevels: 15,
      unlockedLevels: 15,
      totalLevels: 15,
      completionPercentage: 100,
    });
  });
});
