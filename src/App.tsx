import { useCallback, useEffect, useRef, useState } from 'react';
import { HudOverlay } from './components/HudOverlay';
import { DEFAULT_PALETTE_ID, type PaletteId, type ToolMode } from './game/types';
import {
  DEFAULT_BUILD_ENVIRONMENT_SETTINGS,
  getTimeOfDayState,
  normalizeBuildEnvironmentSettings,
  type BuildEnvironmentSettings,
} from './render/environmentSettings';
import { JiangnanEngine } from './scene/JiangnanEngine';

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<JiangnanEngine | null>(null);
  const photoHintTimerRef = useRef<number | null>(null);
  const fileNoticeTimerRef = useRef<number | null>(null);

  const [palette, setPalette] = useState<PaletteId>(DEFAULT_PALETTE_ID);
  const [toolMode, setToolMode] = useState<ToolMode>('build');
  const [muted, setMuted] = useState(false);
  const [musicEnabled, setMusicEnabled] = useState(true);
  const [photoMode, setPhotoMode] = useState(false);
  const [showPhotoHint, setShowPhotoHint] = useState(false);
  const [blockCount, setBlockCount] = useState(0);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);
  const [fileNotice, setFileNotice] = useState<{ message: string; isError: boolean } | null>(null);
  const [environmentSettings, setEnvironmentSettings] = useState<BuildEnvironmentSettings>(
    DEFAULT_BUILD_ENVIRONMENT_SETTINGS,
  );
  const [ambienceVolume, setAmbienceVolume] = useState(0.8);

  // Mount Three.js engine once in isolated sibling ref container so HUD state never rebuilds WebGL
  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    document.body.dataset.state = 'playing';
    document.body.dataset.atmosphere = 'rain';
    document.body.style.backgroundColor = '#D8CBAA';

    const engine = new JiangnanEngine(mountEl, {
      onStatsChange: ({
        blockCount: count,
        canUndo: nextCanUndo,
        canRedo: nextCanRedo,
        undoCount: nextUndoCount,
        redoCount: nextRedoCount,
      }) => {
        setBlockCount(count);
        setCanUndo(nextCanUndo);
        setCanRedo(nextCanRedo);
        setUndoCount(nextUndoCount);
        setRedoCount(nextRedoCount);
        document.body.dataset.blocks = String(count);
        document.body.dataset.canUndo = String(nextCanUndo);
        document.body.dataset.canRedo = String(nextCanRedo);
        document.body.dataset.undoCount = String(nextUndoCount);
      },
    });
    engineRef.current = engine;

    return () => {
      if (photoHintTimerRef.current) window.clearTimeout(photoHintTimerRef.current);
      if (fileNoticeTimerRef.current) window.clearTimeout(fileNoticeTimerRef.current);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Keyboard shortcuts: Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z, Escape, M
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey) {
        const keyLower = e.key.toLowerCase();
        if (keyLower === 'z' && !e.shiftKey) {
          e.preventDefault();
          engineRef.current?.undo();
          return;
        }
        if (keyLower === 'y' || (keyLower === 'z' && e.shiftKey)) {
          e.preventDefault();
          engineRef.current?.redo();
          return;
        }
      }

      if (e.key === 'Escape') {
        if (photoMode) {
          setPhotoMode(false);
          engineRef.current?.setPhotoMode(false);
        }
      } else if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        engineRef.current?.resetCameraView();
      } else if (e.key === 'm' || e.key === 'M') {
        setMuted((prev) => {
          const next = !prev;
          engineRef.current?.setMuted(next);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [photoMode]);

  const handleSelectPalette = useCallback((next: PaletteId) => {
    setPalette(next);
    engineRef.current?.setPalette(next);
  }, []);

  const handleSelectToolMode = useCallback((mode: ToolMode) => {
    setToolMode(mode);
    engineRef.current?.setToolMode(mode);
  }, []);

  const handleEnvironmentSettingsChange = useCallback((update: Partial<BuildEnvironmentSettings>) => {
    setEnvironmentSettings((current) => {
      const merged = { ...current, ...update };
      if (update.timeOfDay !== undefined) {
        const time = getTimeOfDayState(update.timeOfDay);
        merged.sunAzimuthDeg = time.sunAzimuthDeg;
        merged.sunElevationDeg = time.sunElevationDeg;
        merged.lightIntensity = time.lightIntensity;
      }
      const next = normalizeBuildEnvironmentSettings(merged);
      engineRef.current?.setEnvironmentSettings(next);
      return next;
    });
  }, []);

  const handleAmbienceVolumeChange = useCallback((volume: number) => {
    setAmbienceVolume(volume);
    engineRef.current?.setAmbienceVolume(volume);
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      engineRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const handleToggleMusic = useCallback(() => {
    setMusicEnabled((prev) => {
      const next = !prev;
      engineRef.current?.setMusicEnabled(next);
      return next;
    });
  }, []);

  const handleEnterPhotoMode = useCallback(() => {
    setPhotoMode(true);
    setShowPhotoHint(true);
    engineRef.current?.setPhotoMode(true);
    if (photoHintTimerRef.current) window.clearTimeout(photoHintTimerRef.current);
    photoHintTimerRef.current = window.setTimeout(() => {
      setShowPhotoHint(false);
    }, 1800);
  }, []);

  const handleExitPhotoMode = useCallback(() => {
    setPhotoMode(false);
    setShowPhotoHint(false);
    engineRef.current?.setPhotoMode(false);
  }, []);

  const showFileNotice = useCallback((message: string, isError = false) => {
    setFileNotice({ message, isError });
    if (fileNoticeTimerRef.current) window.clearTimeout(fileNoticeTimerRef.current);
    fileNoticeTimerRef.current = window.setTimeout(() => setFileNotice(null), 3600);
  }, []);

  const handleUndo = useCallback(() => {
    engineRef.current?.undo();
  }, []);

  const handleRedo = useCallback(() => {
    engineRef.current?.redo();
  }, []);

  const handleRandomIsland = useCallback(() => {
    engineRef.current?.generateRandomIsland();
  }, []);

  const handleClearIsland = useCallback(() => {
    engineRef.current?.clearIsland();
  }, []);

  const handleSaveIsland = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) {
      showFileNotice('场景尚未准备好，暂时无法保存。', true);
      return;
    }

    try {
      const blob = new Blob([engine.exportIslandText()], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `口袋江南-${new Date().toISOString().slice(0, 10)}.txt`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showFileNotice('建模数据已下载为 TXT。');
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      showFileNotice(`保存失败：${detail}`, true);
    }
  }, [showFileNotice]);

  const handleLoadIslandFile = useCallback(async (file: File) => {
    const engine = engineRef.current;
    if (!engine) {
      showFileNotice('场景尚未准备好，暂时无法加载。', true);
      return;
    }

    try {
      const loaded = engine.importIslandText(await file.text());
      if (!loaded) throw new Error('文件内容无法识别为有效存档。');
      showFileNotice(`已加载「${file.name}」。`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      showFileNotice(`加载失败：${detail}`, true);
    }
  }, [showFileNotice]);

  return (
    <main className="relative h-full w-full overflow-hidden">
      {/* Isolated full-bleed WebGL canvas container (never reconciled by React HUD updates) */}
      <div
        ref={canvasMountRef}
        data-testid="jiangnan-canvas-container"
        className="fixed inset-0 h-full w-full"
      />

      {/* Minimalist Chinese HUD Overlay */}
      <HudOverlay
        palette={palette}
        toolMode={toolMode}
        muted={muted}
        musicEnabled={musicEnabled}
        photoMode={photoMode}
        showPhotoHint={showPhotoHint}
        blockCount={blockCount}
        canUndo={canUndo}
        canRedo={canRedo}
        undoCount={undoCount}
        redoCount={redoCount}
        fileNotice={fileNotice}
        environmentSettings={environmentSettings}
        ambienceVolume={ambienceVolume}
        onAmbienceVolumeChange={handleAmbienceVolumeChange}
        onSelectPalette={handleSelectPalette}
        onSelectToolMode={handleSelectToolMode}
        onEnvironmentSettingsChange={handleEnvironmentSettingsChange}
        onToggleMute={handleToggleMute}
        onToggleMusic={handleToggleMusic}
        onEnterPhotoMode={handleEnterPhotoMode}
        onExitPhotoMode={handleExitPhotoMode}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onRandomIsland={handleRandomIsland}
        onClearIsland={handleClearIsland}
        onSaveIsland={handleSaveIsland}
        onLoadIslandFile={handleLoadIslandFile}
      />
    </main>
  );
}
