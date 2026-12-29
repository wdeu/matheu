import React, { useState, useEffect, useRef } from "react";
import {
  Volume2,
  VolumeX,
  RotateCcw,
} from "lucide-react";
import LevelSystem from "./levelSystem.js";
import LevelSelector from "./LevelSelector.jsx";
import { loadDailyStats, recordDailyAnswer } from "./dailyStats.js";
import ttsService from "./ttsService.js";
import { useTranslation } from 'react-i18next';
import MainMenu from './components/MainMenu.jsx';
import QuizResults from './components/QuizResults.jsx';
import LevelComplete from './components/LevelComplete.jsx';

// Rechenart + Schwierigkeit bleiben lokal auf dem Gerät gespeichert
const QUICK_PICK_KEY = 'matheu.quickPick';
const OPERATIONS = ['+', '-', '*', '/'];
const DIFFICULTY_LEVELS = ['easy', 'medium', 'hard'];

function loadQuickPick() {
  try {
    const saved = JSON.parse(localStorage.getItem(QUICK_PICK_KEY)) || {};
    return {
      operation: OPERATIONS.includes(saved.operation) ? saved.operation : '+',
      difficulty: DIFFICULTY_LEVELS.includes(saved.difficulty) ? saved.difficulty : 'medium',
    };
  } catch {
    return { operation: '+', difficulty: 'medium' };
  }
}

// Kleine Serie: alle 5 richtigen Antworten in Folge ein dezenter Effekt
const STREAK_STEP = 5;
const STREAK_COLORS = ['#10b981', '#14b8a6', '#06b6d4', '#f59e0b', '#10b981'];

const MathTrainerApp = () => {
  const { t, i18n } = useTranslation();
  const [levelSystem] = useState(() => new LevelSystem());
  const [settings, setSettings] = useState(() => ({
    ...loadQuickPick(),
    feedbackStyle: "minimal", // Default: nur ✅/❌ ohne Text
    voiceURI: "",
    speechRate: 0.9,
    autoPlayNext: true,
    showEquation: true,
    kopfrechnenMode: true,
    voiceEnabled: true,
  }));

  const [mode, setMode] = useState("menu"); // menu, levels, practice, quiz, results, level-practice
  const [currentProblem, setCurrentProblem] = useState(null);
  const [userAnswer, setUserAnswer] = useState("");
  const [feedback, setFeedback] = useState(null);
  const [score, setScore] = useState({ correct: 0, total: 0 });
  const [quizQuestions, setQuizQuestions] = useState([]);
  const [quizIndex, setQuizIndex] = useState(0);
  const [showSettings, setShowSettings] = useState(false);
  const [classroomMode, setClassroomModeState] = useState(false);
  const preClassroomSettingsRef = useRef(null);
  const [dailyStats, setDailyStats] = useState(loadDailyStats);

  // Silent whenever classroom mode forces it, or the learner muted voice themselves
  const voiceMuted = classroomMode || !settings.voiceEnabled;

  // Level system state
  const [currentLevelId, setCurrentLevelId] = useState(null);
  const [levelProblems, setLevelProblems] = useState([]);
  const [levelProblemIndex, setLevelProblemIndex] = useState(0);
  const [levelScore, setLevelScore] = useState({ correct: 0, total: 0 });
  const [showLevelComplete, setShowLevelComplete] = useState(false);
  const [levelCompleteData, setLevelCompleteData] = useState(null);

  const inputRef = useRef(null);
  // Weiter/Zurück/Start erhöhen die Nummer und machen ältere Auto-Weiter-Timer ungültig
  const autoNextRun = useRef(0);
  const nextQuestionRef = useRef(null);
  const [streak, setStreak] = useState(0);
  // Bumped on every new problem so the problem tile replays its enter animation
  const [problemSeq, setProblemSeq] = useState(0);

  useEffect(() => {
    setProblemSeq((n) => n + 1);
  }, [currentProblem]);

  useEffect(() => {
    try {
      localStorage.setItem(QUICK_PICK_KEY, JSON.stringify({
        operation: settings.operation,
        difficulty: settings.difficulty,
      }));
    } catch {
      // Storage unavailable (private mode etc.) — selection just won't persist
    }
  }, [settings.operation, settings.difficulty]);

  // Initialize TTS service when component mounts
  useEffect(() => {
    // Preload common phrases for better performance
    const initializeTTS = async () => {
      try {
        console.log("🔄 Initializing OpenAI TTS...");
        await ttsService.preloadCommonPhrases();
        console.log("✅ TTS initialized successfully");
      } catch (error) {
        console.warn("⚠️ TTS initialization failed, will use fallback:", error);
      }
    };

    initializeTTS();
  }, []);

  // Sync TTS language when i18n language changes
  useEffect(() => {
    ttsService.setLanguage(i18n.language);
  }, [i18n.language]);

  // Close settings modal on Escape key
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && showSettings) {
        setShowSettings(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [showSettings]);

  // Classroom mode: force the problem onto the screen (no audio-only states)
  // while active, and restore whatever the settings were before activating it.
  const setClassroomMode = (active) => {
    if (active) {
      preClassroomSettingsRef.current = {
        kopfrechnenMode: settings.kopfrechnenMode,
        showEquation: settings.showEquation,
      };
      setSettings((prev) => ({ ...prev, kopfrechnenMode: false, showEquation: true }));
    } else if (preClassroomSettingsRef.current) {
      const restored = preClassroomSettingsRef.current;
      setSettings((prev) => ({ ...prev, ...restored }));
      preClassroomSettingsRef.current = null;
    }
    setClassroomModeState(active);
  };

  const difficultyRanges = {
    "+": {
      easy: { min: 1, max: 10 },
      medium: { min: 1, max: 20 },
      hard: { min: 10, max: 50 },
    },
    "-": {
      easy: { min: 1, max: 10 },
      medium: { min: 1, max: 20 },
      hard: { min: 10, max: 50 },
    },
    "*": {
      easy: { min: 1, max: 5 },
      medium: { min: 2, max: 10 },
      hard: { min: 5, max: 12 },
    },
    "/": {
      easy: { min: 1, max: 5 },
      medium: { min: 1, max: 10 },
      hard: { min: 1, max: 12 },
    },
  };

  const getFeedbackMessages = () => {
    return {
      encouraging: {
        correct: t('feedback.encouraging.correct', { returnObjects: true }),
        incorrect: t('feedback.encouraging.incorrect', { returnObjects: true }),
      },
      simple: {
        correct: t('feedback.simple.correct', { returnObjects: true }),
        incorrect: t('feedback.simple.incorrect', { returnObjects: true }),
      },
      playful: {
        correct: t('feedback.playful.correct', { returnObjects: true }),
        incorrect: t('feedback.playful.incorrect', { returnObjects: true }),
      },
      teacher: {
        correct: t('feedback.teacher.correct', { returnObjects: true }),
        incorrect: t('feedback.teacher.incorrect', { returnObjects: true }),
      },
    };
  };

  const generateProblem = () => {
    const { operation, difficulty } = settings;
    const range = difficultyRanges[operation][difficulty];

    let num1, num2, answer;

    if (operation === "/") {
      // For division, ensure whole number results
      num2 =
        Math.floor(Math.random() * (range.max - range.min + 1)) + range.min;
      const multiplier =
        Math.floor(Math.random() * (range.max - range.min + 1)) + range.min;
      num1 = num2 * multiplier;
      answer = multiplier;
    } else if (operation === "-") {
      // For subtraction, ensure positive results (num1 >= 2 so num2 can be < num1)
      num1 =
        Math.floor(Math.random() * (range.max - Math.max(range.min, 2) + 1)) + Math.max(range.min, 2);
      num2 = Math.floor(Math.random() * (num1 - 1)) + 1;
      answer = num1 - num2;
    } else if (operation === "*") {
      num1 =
        Math.floor(Math.random() * (range.max - range.min + 1)) + range.min;
      num2 =
        Math.floor(Math.random() * (range.max - range.min + 1)) + range.min;
      answer = num1 * num2;
    } else {
      // addition
      num1 =
        Math.floor(Math.random() * (range.max - range.min + 1)) + range.min;
      num2 =
        Math.floor(Math.random() * (range.max - range.min + 1)) + range.min;
      answer = num1 + num2;
    }

    return { num1, num2, operation, answer };
  };

  // Verdoppeln und Halbieren (Stufe 16) haben statt einer Rechnung einen Satz
  const problemSentence = ({ operation, num1 }) => {
    if (operation === "double") return t('problem.double', { num: num1 });
    if (operation === "half") return t('problem.half', { num: num1 });
    return null;
  };

  const speakProblem = async (problem, inputRef, force = false) => {
    try {
      const operationWords = {
        "+": t('operations.plus'),
        "-": t('operations.minus'),
        "*": t('operations.times'),
        "/": t('operations.divided'),
      };

      const text = problemSentence(problem) ?? t('problem.question', {
        num1: problem.num1,
        operation: operationWords[problem.operation],
        num2: problem.num2,
      });

      // Muted (classroom mode or manual voice-off): the problem is read from the screen
      // instead. `force` speaks anyway — used when the learner just switched voice on,
      // since the settings state update hasn't flushed into voiceMuted yet.
      if (!voiceMuted || force) {
        console.log("🎤 Speaking problem:", text);
        await ttsService.speak(text);
      }

      // Focus input field after speech ends
      if (inputRef && inputRef.current) {
        inputRef.current.focus();
      }
    } catch (error) {
      console.error("❌ TTS failed for problem:", error);
    }
  };

  const speakFeedback = async (text, isCorrect) => {
    const run = autoNextRun.current;
    try {
      // Clean text from emojis for better TTS
      const cleanText = text.replace(
        /[🌟🎉⭐💪🌈😊🎯✓✗👑🎈🎊🚀🐰🐸🦊🐻📚📝✏️📖🤔📐🔢📏]/g,
        ""
      );

      // Muted (classroom mode or manual voice-off): keep the ✅/❌ feedback visual-only
      if (!voiceMuted) {
        console.log("🎤 Speaking feedback:", cleanText);
        await ttsService.speak(cleanText, isCorrect);
      }

      // Auto-advance after speech finishes (await above waits for onend).
      // Without speech, give a longer pause to read the feedback.
      if (settings.autoPlayNext) {
        setTimeout(() => {
          if (run === autoNextRun.current) nextQuestionRef.current();
        }, voiceMuted ? 1500 : 500);
      }
    } catch (error) {
      console.error("❌ TTS failed for feedback:", error);
    }
  };

  const startPractice = () => {
    autoNextRun.current++;
    const problem = generateProblem();
    setCurrentProblem(problem);
    setMode("practice");
    setStreak(0);
    setUserAnswer("");
    setFeedback(null);
    setTimeout(() => speakProblem(problem, inputRef), 300);
  };

  const startQuiz = () => {
    autoNextRun.current++;
    const questions = Array.from({ length: 10 }, () => generateProblem());
    setQuizQuestions(questions);
    setQuizIndex(0);
    setCurrentProblem(questions[0]);
    setMode("quiz");
    setStreak(0);
    setScore({ correct: 0, total: 0 });
    setUserAnswer("");
    setFeedback(null);
    setTimeout(() => speakProblem(questions[0], inputRef), 300);
  };

  // Level System Functions
  const startLevelPractice = (levelId) => {
    autoNextRun.current++;
    const level = levelSystem.getLevel(levelId);
    if (!level) return;

    levelSystem.setCurrentLevel(levelId);
    setCurrentLevelId(levelId);

    const problems = levelSystem.generateProblems(levelId);
    setLevelProblems(problems);
    setLevelProblemIndex(0);
    setLevelScore({ correct: 0, total: 0 });
    setStreak(0);

    if (problems.length > 0) {
      const firstProblem = parseProblem(problems[0]);
      setCurrentProblem(firstProblem);
      setMode("level-practice");
      setUserAnswer("");
      setFeedback(null);

      // Handle special level 9 with explanation
      if (levelId === "1-9") {
        speakLevelExplanation(level);
      } else {
        setTimeout(() => speakProblem(firstProblem, inputRef), 300);
      }
    }
  };

  const parseProblem = (problemStr) => {
    const sentence = problemStr.match(/^(double|half):(\d+)$/);
    if (sentence) {
      const num1 = parseInt(sentence[2]);
      return { num1, operation: sentence[1], answer: sentence[1] === "double" ? num1 * 2 : num1 / 2 };
    }

    const match = problemStr.match(/(\d+)([\+\-\*\/])(\d+)/);
    if (!match) return null;

    const [, num1, operation, num2] = match;
    const n1 = parseInt(num1);
    const n2 = parseInt(num2);
    let answer;

    switch (operation) {
      case "+":
        answer = n1 + n2;
        break;
      case "-":
        answer = n1 - n2;
        break;
      case "*":
        answer = n1 * n2;
        break;
      case "/":
        answer = n1 / n2;
        break;
      default:
        return null;
    }

    return { num1: n1, num2: n2, operation, answer };
  };

  const speakLevelExplanation = (level) => {
    if ("speechSynthesis" in window && level.explanation) {
      const utterance = new SpeechSynthesisUtterance(level.explanation);
      utterance.lang = i18n.language === 'pt' ? 'pt-PT' : 'de-DE';
      utterance.rate = settings.speechRate;

      if (settings.voiceURI) {
        const voices = window.speechSynthesis.getVoices();
        const selectedVoice = voices.find(
          (v) => v.voiceURI === settings.voiceURI
        );
        if (selectedVoice) utterance.voice = selectedVoice;
      }

      utterance.onend = () => {
        setTimeout(() => {
          if (levelProblems.length > 0) {
            const firstProblem = parseProblem(levelProblems[0]);
            if (firstProblem) {
              speakProblem(firstProblem, inputRef);
            }
          }
        }, 1000);
      };

      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    }
  };

  const checkAnswer = () => {
    const isCorrect = parseInt(userAnswer) === currentProblem.answer;
    const feedbackMessages = getFeedbackMessages();
    
    let message;
    
    if (settings.feedbackStyle === "minimal") {
      // Minimalistisches Feedback: nur Emoji, kein Text
      message = isCorrect ? "✅" : "❌";
    } else {
      // Verbales Feedback aus Translation-Files
      const messages =
        feedbackMessages[settings.feedbackStyle][
          isCorrect ? "correct" : "incorrect"
        ];
      message = messages[Math.floor(Math.random() * messages.length)];
    }

    const newStreak = isCorrect ? streak + 1 : 0;
    setStreak(newStreak);

    setFeedback({
      isCorrect,
      message,
      correctAnswer: currentProblem.answer,
      streakMilestone: isCorrect && newStreak % STREAK_STEP === 0,
    });

    // Speak feedback only if NOT minimal
    if (settings.feedbackStyle !== "minimal") {
      // In level practice, we always advance, so give appropriate feedback
      if (mode === "level-practice") {
        const encouragingMessage = isCorrect
          ? message
          : `${message} ${t('feedback.nextTask')}`;
        speakFeedback(encouragingMessage, isCorrect);
      } else {
        speakFeedback(message, isCorrect);
      }
    } else if (settings.autoPlayNext) {
      // Auto-advance for minimal feedback without speech
      const run = autoNextRun.current;
      setTimeout(() => {
        if (run === autoNextRun.current) nextQuestionRef.current();
      }, 1500); // 1.5s delay to see ✅/❌
    }

    if (mode === "practice") {
      setScore((prev) => ({
        correct: prev.correct + (isCorrect ? 1 : 0),
        total: prev.total + 1,
      }));
    } else if (mode === "level-practice") {
      // Record answer in level system
      levelSystem.recordAnswer(currentLevelId, isCorrect);
      setLevelScore((prev) => ({
        correct: prev.correct + (isCorrect ? 1 : 0),
        total: prev.total + 1,
      }));
    } else if (mode === "quiz") {
      setScore((prev) => ({
        correct: prev.correct + (isCorrect ? 1 : 0),
        total: prev.total + 1,
      }));
    }

    // Today's practice count, split solo/classroom, independent of practice/quiz/level mode
    setDailyStats((prev) => recordDailyAnswer(prev, classroomMode ? 'classroom' : 'solo', isCorrect));
  };

  const nextQuestion = () => {
    autoNextRun.current++;
    if (mode === "practice") {
      const problem = generateProblem();
      setCurrentProblem(problem);
      setUserAnswer("");
      setFeedback(null);
      setTimeout(() => speakProblem(problem, inputRef), 300);
    } else if (mode === "level-practice") {
      const nextIndex = levelProblemIndex + 1;
      if (nextIndex < levelProblems.length) {
        setLevelProblemIndex(nextIndex);
        const nextProblem = parseProblem(levelProblems[nextIndex]);
        setCurrentProblem(nextProblem);
        setUserAnswer("");
        setFeedback(null);
        setTimeout(() => speakProblem(nextProblem, inputRef), 300);
      } else {
        // Level completed - check if 80% or more answers were correct
        const finalScore = levelScore.correct;
        const accuracy = (finalScore / levelProblems.length) * 100;

        if (accuracy >= 80) {
          // Level passed with 80% or better
          const completionData = levelSystem.completeLevel(currentLevelId);
          setLevelCompleteData(completionData);
          setShowLevelComplete(true);
        } else {
          // Not all correct, restart level
          setLevelProblemIndex(0);
          const firstProblem = parseProblem(levelProblems[0]);
          setCurrentProblem(firstProblem);
          setLevelScore({ correct: 0, total: 0 });
          setUserAnswer("");
          setFeedback(null);
          setTimeout(() => speakProblem(firstProblem, inputRef), 300);
        }
      }
    } else if (mode === "quiz") {
      if (quizIndex < quizQuestions.length - 1) {
        const nextIdx = quizIndex + 1;
        setQuizIndex(nextIdx);
        setCurrentProblem(quizQuestions[nextIdx]);
        setUserAnswer("");
        setFeedback(null);
        setTimeout(() => speakProblem(quizQuestions[nextIdx], inputRef), 300);
      } else {
        setMode("results");
      }
    }
  };

  nextQuestionRef.current = nextQuestion;

  const handleKeyPress = (e) => {
    if (e.key === "Enter" && userAnswer && !feedback) {
      checkAnswer();
    }
  };

  const operationSymbols = {
    "+": "+",
    "-": "-",
    "*": "×",
    "/": "÷",
  };

  // --- Render based on mode ---

  if (mode === "menu") {
    return (
      <MainMenu
        settings={settings}
        setSettings={setSettings}
        showSettings={showSettings}
        onOpenSettings={() => setShowSettings(true)}
        onCloseSettings={() => setShowSettings(false)}
        classroomMode={classroomMode}
        onSetClassroomMode={setClassroomMode}
        onLevels={() => setMode("levels")}
        onPractice={startPractice}
        onQuiz={startQuiz}
        score={score}
        dailyStats={dailyStats}
      />
    );
  }

  if (mode === "levels") {
    return (
      <LevelSelector
        levelSystem={levelSystem}
        onLevelSelect={startLevelPractice}
        onBack={() => setMode("menu")}
      />
    );
  }

  if (mode === "results") {
    return (
      <QuizResults
        score={score}
        onBackToMenu={() => {
          setMode("menu");
          setScore({ correct: 0, total: 0 });
        }}
      />
    );
  }

  if (showLevelComplete && levelCompleteData) {
    return (
      <LevelComplete
        currentLevelId={currentLevelId}
        levelCompleteData={levelCompleteData}
        onNextLevel={() => {
          setShowLevelComplete(false);
          startLevelPractice(levelCompleteData.nextLevelUnlocked);
        }}
        onLevelSelection={() => {
          setShowLevelComplete(false);
          setMode("levels");
        }}
        onMainMenu={() => {
          setShowLevelComplete(false);
          setMode("menu");
        }}
      />
    );
  }

  // Practice / Quiz / Level-practice view
  return (
    <div className='min-h-screen app-bg p-8'>
      <div className='max-w-2xl mx-auto'>
        <div className='app-card rounded-3xl shadow-2xl' style={{ overflow: 'hidden' }}>
          {/* iOS-style header bar */}
          <div className='settings-bar' style={{ justifyContent: 'space-between', padding: '0 1rem' }}>
            <h2 className='level-title text-emerald-600' style={{ margin: 0 }}>
              {mode === "practice"
                ? t('modes.practice')
                : mode === "level-practice"
                ? t('modes.level', { level: currentLevelId?.split("-")[1] })
                : t('modes.quiz', { current: quizIndex + 1, total: 10 })}
            </h2>
            <button
              onClick={() => {
                autoNextRun.current++;
                setMode("menu");
              }}
              className='ios-btn ios-btn-gray'
              style={{ width: 'auto', minHeight: '34px', padding: '0.375rem 1rem', fontSize: '0.875rem', borderRadius: '0.5rem' }}
            >
              {t('buttons.back')}
            </button>
          </div>

          <div className='practice-container'>
            {mode === "quiz" && (
              <div style={{ marginBottom: 'clamp(0.75rem, 2vw, 1rem)' }}>
                <div className='flex gap-1'>
                  {quizQuestions.map((_, idx) => (
                    <div
                      key={idx}
                      className={`flex-1 rounded`}
                      style={{
                        height: '6px',
                        background: idx < quizIndex ? '#10b981' : idx === quizIndex ? '#14b8a6' : '#e5e7eb',
                        borderRadius: '3px',
                      }}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Problem display area */}
            <div className='problem-area'>
              <div key={problemSeq} className='problem-enter' style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 'clamp(0.5rem, 2vw, 1rem)' }}>
                {!voiceMuted && (
                <button
                  onClick={() => speakProblem(currentProblem, inputRef)}
                  style={{
                    padding: 'clamp(0.5rem, 2vw, 0.75rem)',
                    background: '#fff',
                    color: '#0d9488',
                    border: 'none',
                    borderRadius: '50%',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    minWidth: '44px',
                    minHeight: '44px',
                    transition: 'background 150ms',
                  }}
                  title={t('buttons.readAloud')}
                  aria-label={t('buttons.readAloud')}
                >
                  <Volume2 size={24} />
                </button>
                )}
                {settings.kopfrechnenMode && !voiceMuted ? (
                  <div className='problem-display text-emerald-600'>
                    {t('problem.mentalMath')}
                  </div>
                ) : settings.showEquation || voiceMuted ? (
                  problemSentence(currentProblem) ? (
                    <div className='problem-display text-gray-800' style={{ fontSize: 'clamp(1.5rem, 6vw, 2.5rem)', textAlign: 'center' }}>
                      {problemSentence(currentProblem)}
                    </div>
                  ) : (
                    <div className='problem-display text-gray-800'>
                      {currentProblem.num1}{" "}
                      {operationSymbols[currentProblem.operation]}{" "}
                      {currentProblem.num2} = ?
                    </div>
                  )
                ) : (
                  <div className='problem-display text-gray-500 italic' style={{ fontSize: 'clamp(1.5rem, 6vw, 2.5rem)' }}>
                    {t('problem.listenCarefully')} 👂
                  </div>
                )}
                {!classroomMode && (
                  <button
                    onClick={() => {
                      const turningOn = !settings.voiceEnabled;
                      setSettings((prev) => ({ ...prev, voiceEnabled: !prev.voiceEnabled }));
                      if (turningOn && currentProblem) {
                        speakProblem(currentProblem, inputRef, true);
                      } else if (!turningOn && inputRef.current) {
                        inputRef.current.focus();
                      }
                    }}
                    style={{
                      padding: 'clamp(0.5rem, 2vw, 0.75rem)',
                      background: settings.voiceEnabled ? 'rgba(255,255,255,0.22)' : '#fff',
                      color: settings.voiceEnabled ? '#fff' : '#0d9488',
                      border: 'none',
                      borderRadius: '50%',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      minWidth: '44px',
                      minHeight: '44px',
                      transition: 'background 150ms, color 150ms',
                    }}
                    aria-label={settings.voiceEnabled ? t('buttons.muteVoice') : t('buttons.unmuteVoice')}
                    title={settings.voiceEnabled ? t('buttons.muteVoice') : t('buttons.unmuteVoice')}
                  >
                    {settings.voiceEnabled ? <VolumeX size={24} /> : <Volume2 size={24} />}
                  </button>
                )}
              </div>
            </div>

            {/* iOS-style input */}
            <div style={{ marginBottom: 'clamp(0.75rem, 3vw, 1.5rem)' }}>
              <input
                ref={inputRef}
                type='number'
                inputMode='numeric'
                pattern='[0-9]*'
                value={userAnswer}
                onChange={(e) => setUserAnswer(e.target.value)}
                onKeyPress={handleKeyPress}
                placeholder={t('problem.placeholder')}
                disabled={feedback !== null}
                className={`ios-input${feedback ? (feedback.isCorrect ? ' is-correct' : ' is-wrong') : ''}`}
              />
            </div>

            {/* Action buttons */}
            {!feedback ? (
              <button
                onClick={checkAnswer}
                disabled={!userAnswer}
                className='ios-btn ios-btn-green shadow-lg'
              >
                {t('buttons.check')}
              </button>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'clamp(0.75rem, 2vw, 1rem)' }}>
                <div
                  className={`feedback-card${feedback.streakMilestone ? ' is-streak' : ''}`}
                  style={{
                    background: feedback.isCorrect
                      ? 'linear-gradient(to right, #dcfce7, #bbf7d0)'
                      : 'linear-gradient(to right, #fee2e2, #fecaca)',
                    borderColor: feedback.isCorrect ? '#4ade80' : '#f87171',
                  }}
                >
                  <p className={`feedback-text fb-pop${settings.feedbackStyle === "minimal" ? ' is-symbol' : ''}`}>
                    {feedback.message}
                  </p>
                  {feedback.streakMilestone && (
                    <div className='streak-row' aria-hidden='true'>
                      {STREAK_COLORS.map((c, i) => (
                        <span key={i} style={{ '--c': c, '--i': i }} />
                      ))}
                    </div>
                  )}
                  {!feedback.isCorrect && (
                    <p className='feedback-answer fb-reveal'>
                      {t('problem.correctAnswer')}{" "}
                      <span style={{ fontWeight: 700, fontSize: 'clamp(1.25rem, 5vw, 1.75rem)' }}>
                        {feedback.correctAnswer}
                      </span>
                    </p>
                  )}
                </div>

                <button
                  onClick={nextQuestion}
                  className='ios-btn ios-btn-purple shadow-lg'
                >
                  {mode === "quiz" && quizIndex === quizQuestions.length - 1 ? (
                    <>{t('buttons.showResults')}</>
                  ) : settings.autoPlayNext ? (
                    <>
                      <RotateCcw size={20} />
                      {t('buttons.autoLoading')}
                    </>
                  ) : (
                    <>
                      <RotateCcw size={20} />
                      {t('buttons.next')}
                    </>
                  )}
                </button>
              </div>
            )}

            {/* Score bar */}
            <div className='score-bar'>
              {mode === "level-practice" ? (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem', flexWrap: 'wrap', gap: '0.25rem' }}>
                    <span style={{ fontSize: 'clamp(0.8rem, 3vw, 1rem)', fontWeight: 600, color: '#374151' }}>
                      {t('score.question', { current: levelProblemIndex + 1, total: levelProblems.length })}
                    </span>
                    <span style={{ fontSize: 'clamp(0.8rem, 3vw, 1rem)', fontWeight: 600, color: '#374151' }}>
                      {t('score.correct')}: {levelScore.correct} | {t('score.total')}: {levelScore.total}
                    </span>
                  </div>
                  <div className='w-full bg-gray-200 rounded-full' style={{ height: '6px' }}>
                    <div
                      style={{
                        width: `${((levelProblemIndex + 1) / levelProblems.length) * 100}%`,
                        height: '6px',
                        borderRadius: '3px',
                        background: '#10b981',
                        transition: 'width 300ms',
                      }}
                    ></div>
                  </div>
                  <p style={{ textAlign: 'center', fontSize: 'clamp(0.75rem, 2.5vw, 0.875rem)', fontWeight: 500, color: '#6b7280', marginTop: '0.5rem' }}>
                    {t('score.successRate', { percent: 80 })}
                  </p>
                </div>
              ) : (
                <p style={{ textAlign: 'center', color: '#4b5563', fontSize: 'clamp(0.875rem, 3vw, 1rem)', margin: 0 }}>
                  {t('score.correct')}: {score.correct} | {t('score.total')}: {score.total}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default MathTrainerApp;
