import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  FileText,
  RotateCcw,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  buildFfmpegCommand,
  generateAssFromBlocks,
  parseSrtContent,
  PreviewEvent,
  runSelfTest,
} from './lib/srtToAss';

const FONT_URL =
  'https://raw.githubusercontent.com/google/fonts/main/ofl/anton/Anton-Regular.ttf';

type FontState =
  | { status: 'loading' }
  | { status: 'ready'; blob: Blob; source: 'remote' | 'local' }
  | { status: 'failed' };

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const manualFontInputRef = useRef<HTMLInputElement | null>(null);
  const commandTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const resultsSectionRef = useRef<HTMLElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const [srtRawContent, setSrtRawContent] = useState<string | null>(null);
  const [srtFileName, setSrtFileName] = useState<string>('');
  const [srtFileSize, setSrtFileSize] = useState<number>(0);
  const [videoName, setVideoName] = useState<string>('');
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [generated, setGenerated] = useState<{
    assContent: string;
    assFilename: string;
    ffmpegCommand: string;
    blockCount: number;
    previewEvents: PreviewEvent[];
  } | null>(null);

  const [isPreviewOpen, setIsPreviewOpen] = useState<boolean>(true);
  const [copied, setCopied] = useState<boolean>(false);
  const [fontState, setFontState] = useState<FontState>({ status: 'loading' });

  const selfTest = useMemo(() => runSelfTest(), []);

  const fetchAntonFont = useCallback(async (): Promise<Blob | null> => {
    setFontState({ status: 'loading' });
    try {
      const response = await fetch(FONT_URL, { mode: 'cors' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const blob = await response.blob();
      if (!blob || blob.size === 0) {
        throw new Error('Leere Schriftdatei empfangen');
      }
      setFontState({ status: 'ready', blob, source: 'remote' });
      return blob;
    } catch {
      setFontState({ status: 'failed' });
      return null;
    }
  }, []);

  useEffect(() => {
    void fetchAntonFont();
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, [fetchAntonFont]);

  const handleSrtFile = useCallback((file: File | undefined | null) => {
    if (!file) return;
    setErrorMsg(null);

    if (file.size === 0) {
      setSrtRawContent(null);
      setSrtFileName(file.name);
      setSrtFileSize(0);
      setGenerated(null);
      setErrorMsg('Die ausgewählte .srt-Datei ist leer.');
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const result = event.target?.result;
      if (typeof result !== 'string') {
        setErrorMsg('Die Datei konnte nicht als UTF-8 Text gelesen werden.');
        return;
      }
      setSrtRawContent(result);
      setSrtFileName(file.name);
      setSrtFileSize(file.size);

      const baseName = file.name.replace(/\.[^/.]+$/, '');
      setVideoName(baseName);
    };
    reader.onerror = () => {
      setErrorMsg('Die Datei konnte vom Browser nicht gelesen werden.');
    };
    reader.readAsText(file, 'UTF-8');
  }, []);

  const handleGenerate = () => {
    setErrorMsg(null);

    if (srtRawContent === null) {
      setErrorMsg('Bitte lade zuerst eine gültige .srt-Datei hoch.');
      return;
    }

    const trimmedInput = videoName.trim();
    const fallbackFromFile = srtFileName
      ? srtFileName.replace(/\.[^/.]+$/, '').trim()
      : '';
    const resolvedName = trimmedInput || fallbackFromFile || 'Video';

    if (resolvedName !== videoName) {
      setVideoName(resolvedName);
    }

    try {
      const blocks = parseSrtContent(srtRawContent);
      const { assContent, previewEvents } = generateAssFromBlocks(
        blocks,
        resolvedName
      );
      const assFilename = `${resolvedName}_Blockschrift.ass`;
      const ffmpegCommand = buildFfmpegCommand(resolvedName);

      setGenerated({
        assContent,
        assFilename,
        ffmpegCommand,
        blockCount: blocks.length,
        previewEvents,
      });
      setIsPreviewOpen(true);

      window.requestAnimationFrame(() => {
        resultsSectionRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
        });
      });
    } catch (err) {
      setGenerated(null);
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unbekannter Fehler beim Verarbeiten der .srt-Datei.'
      );
    }
  };

  const handleDownloadAss = () => {
    if (!generated) return;
    const blob = new Blob([generated.assContent], {
      type: 'text/plain;charset=utf-8',
    });
    triggerBlobDownload(blob, generated.assFilename);
  };

  const handleDownloadFont = async () => {
    if (fontState.status === 'ready') {
      triggerBlobDownload(fontState.blob, 'Anton-Regular.ttf');
      return;
    }
    if (fontState.status === 'loading') {
      const blob = await fetchAntonFont();
      if (blob) {
        triggerBlobDownload(blob, 'Anton-Regular.ttf');
      }
    }
  };

  const handleManualFontSelected = (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setFontState({ status: 'ready', blob: file, source: 'local' });
  };

  const handleCopyCommand = async () => {
    if (!generated) return;
    const cmd = generated.ffmpegCommand;

    let copiedSuccessfully = false;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(cmd);
        copiedSuccessfully = true;
      } catch {
        copiedSuccessfully = false;
      }
    }

    if (!copiedSuccessfully && commandTextareaRef.current) {
      commandTextareaRef.current.focus();
      commandTextareaRef.current.select();
      commandTextareaRef.current.setSelectionRange(0, cmd.length);
      try {
        copiedSuccessfully = document.execCommand('copy');
      } catch {
        copiedSuccessfully = false;
      }
    }

    if (copiedSuccessfully) {
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 2000);
    }
  };

  const handleReset = () => {
    setSrtRawContent(null);
    setSrtFileName('');
    setSrtFileSize(0);
    setVideoName('');
    setIsDragging(false);
    setErrorMsg(null);
    setGenerated(null);
    setIsPreviewOpen(true);
    setCopied(false);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
      <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-8 py-10 sm:py-14 space-y-8">
        {/* Kopfzeile */}
        <header className="space-y-2.5">
          <p className="text-xs font-medium tracking-wide text-zinc-400">
            Lokaler Untertitel-Konverter · 1080×1920
          </p>
          <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-white [text-wrap:balance]">
            SRT → ASS Blockschrift-Generator
          </h1>
          <p className="text-sm sm:text-base text-zinc-400 max-w-2xl leading-relaxed">
            Wandelt <span className="font-mono text-zinc-200">.srt</span>-Dateien direkt im Browser in wortgenau hervorgehobene{' '}
            <span className="font-mono text-zinc-200">.ass</span>-Untertitel im Anton-Blockschrift-Stil um und erstellt den passenden{' '}
            <span className="font-mono text-zinc-200">ffmpeg</span>-Befehl.
          </p>
        </header>

        {/* Eingabebereich */}
        <section
          aria-label="Eingabe"
          className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-5 sm:p-7 space-y-6"
        >
          {/* 1. Drag & Drop Datei-Upload */}
          <div className="space-y-2">
            <label className="block text-sm font-medium text-zinc-200">
              1. SRT-Untertiteldatei hochladen
            </label>
            <div
              role="button"
              tabIndex={0}
              aria-label="SRT-Datei auswählen oder hierher ziehen"
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragEnter={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDragging(true);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDragging(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDragging(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDragging(false);
                const droppedFile = e.dataTransfer?.files?.[0];
                handleSrtFile(droppedFile);
              }}
              className={`min-h-[144px] rounded-xl border-2 border-dashed p-6 flex flex-col items-center justify-center text-center cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400 ${
                isDragging
                  ? 'border-yellow-400 bg-zinc-900'
                  : 'border-zinc-700 hover:border-yellow-400/70 bg-zinc-950/60 hover:bg-zinc-900/80'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".srt,text/plain"
                className="hidden"
                onChange={(e) => {
                  handleSrtFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              {srtFileName ? (
                <FileText className="w-8 h-8 text-yellow-400 mb-2.5" aria-hidden="true" />
              ) : (
                <Upload className="w-8 h-8 text-zinc-500 mb-2.5" aria-hidden="true" />
              )}

              {srtFileName ? (
                <>
                  <p className="text-sm font-medium text-zinc-100">
                    <span className="text-yellow-400 font-semibold">{srtFileName}</span> geladen
                  </p>
                  <p className="mt-1 text-xs text-zinc-400 tabular-nums">
                    {(srtFileSize / 1024).toFixed(1)} KB · Klicken oder neue Datei ziehen zum Ersetzen
                  </p>
                </>
              ) : (
                <>
                  <p className="text-sm font-medium text-zinc-200">
                    <span className="text-yellow-400 underline underline-offset-2">
                      Datei auswählen
                    </span>{' '}
                    oder .srt hierher ziehen
                  </p>
                  <p className="mt-1 text-xs text-zinc-500">
                    UTF-8 Untertiteldatei (.srt)
                  </p>
                </>
              )}
            </div>
          </div>

          {/* 2. Videodatei Name */}
          <div className="space-y-2">
            <label
              htmlFor="videoNameInput"
              className="block text-sm font-medium text-zinc-200"
            >
              2. Videodatei (ohne Endung)
            </label>
            <input
              id="videoNameInput"
              type="text"
              value={videoName}
              onChange={(e) => setVideoName(e.target.value)}
              placeholder="z. B. Vogel"
              autoComplete="off"
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-100 placeholder-zinc-600 text-sm sm:text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400/70 focus-visible:border-yellow-400 transition-colors duration-150"
            />
            <p className="text-xs text-zinc-500">
              Wird automatisch aus dem Dateinamen der .srt übernommen und kann frei angepasst werden.
            </p>
          </div>

          {/* Fehlermeldung */}
          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl bg-red-950/60 border border-red-800/80 p-4 text-sm text-red-200 flex items-start gap-3"
            >
              <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Aktions-Buttons: Generieren & Neu starten */}
          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={handleGenerate}
              className="flex-1 min-h-[48px] py-3 px-6 rounded-xl bg-yellow-400 hover:bg-yellow-300 active:scale-[0.99] text-zinc-950 font-semibold text-base transition-all duration-150 flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-300 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950 whitespace-nowrap"
            >
              <Sparkles className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span>Generieren</span>
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="min-h-[48px] py-3 px-5 rounded-xl bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 hover:text-white font-medium text-sm sm:text-base transition-colors duration-150 flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-500 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Neu starten</span>
            </button>
          </div>
        </section>

        {/* Ergebnisbereich */}
        {generated && (
          <section
            ref={resultsSectionRef}
            aria-label="Ergebnisse"
            className="space-y-6"
          >
            {/* Block 1 & 2: Downloads */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Block 1: Download .ass */}
              <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-5 flex flex-col justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-zinc-400">
                    1 · Untertiteldatei
                  </p>
                  <h2 className="text-base font-semibold text-zinc-100 break-all">
                    {generated.assFilename}
                  </h2>
                  <p className="text-xs text-zinc-400 tabular-nums">
                    {generated.blockCount}{' '}
                    {generated.blockCount === 1 ? 'Block' : 'Blöcke'} ·{' '}
                    {generated.previewEvents.length} Wort-Events
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleDownloadAss}
                  className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-semibold text-sm transition-colors duration-150 flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400 whitespace-nowrap"
                >
                  <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Download .ass</span>
                </button>
              </div>

              {/* Block 2: Download Anton-Regular.ttf */}
              <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-5 flex flex-col justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-zinc-400">
                    2 · Schriftart
                  </p>
                  <h2 className="text-base font-semibold text-zinc-100">
                    Anton-Regular.ttf
                  </h2>
                  <p className="text-xs text-zinc-400 tabular-nums">
                    {fontState.status === 'loading' && 'Wird im Hintergrund geladen…'}
                    {fontState.status === 'ready' &&
                      `${Math.round(fontState.blob.size / 1024)} KB · ${
                        fontState.source === 'local'
                          ? 'Lokal ausgewählt'
                          : 'SIL Open Font License'
                      }`}
                    {fontState.status === 'failed' &&
                      'Automatischer Abruf nicht möglich – bitte lokal wählen'}
                  </p>
                </div>

                {fontState.status === 'failed' ? (
                  <div>
                    <input
                      ref={manualFontInputRef}
                      type="file"
                      accept=".ttf"
                      className="hidden"
                      onChange={handleManualFontSelected}
                    />
                    <button
                      type="button"
                      onClick={() => manualFontInputRef.current?.click()}
                      className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/40 font-medium text-sm transition-colors duration-150 flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                    >
                      <Upload className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>Anton-Regular.ttf einmalig auswählen</span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleDownloadFont}
                    className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 font-semibold text-sm border border-zinc-700 transition-colors duration-150 flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400 whitespace-nowrap"
                  >
                    <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Download Anton-Regular.ttf</span>
                  </button>
                )}
              </div>
            </div>

            {/* Block 3: FFmpeg Terminal-Befehl */}
            <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-zinc-400">
                    3 · Terminal-Befehl
                  </p>
                  <h2 className="text-base font-semibold text-zinc-100">
                    FFmpeg-Aufruf zum Einbrennen
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={handleCopyCommand}
                  className={`min-h-[40px] px-4 py-2 rounded-xl font-semibold text-sm transition-colors duration-150 flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400 ${
                    copied
                      ? 'bg-emerald-400 text-zinc-950'
                      : 'bg-yellow-400 hover:bg-yellow-300 text-zinc-950'
                  }`}
                >
                  {copied ? (
                    <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <Copy className="w-4 h-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>{copied ? 'Kopiert!' : 'Kopieren'}</span>
                </button>
              </div>

              <textarea
                ref={commandTextareaRef}
                readOnly
                rows={2}
                aria-label="FFmpeg Terminal-Befehl"
                value={generated.ffmpegCommand}
                onClick={(e) => e.currentTarget.select()}
                className="w-full p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 font-mono text-xs sm:text-sm text-yellow-300 focus:outline-none focus:border-zinc-700 resize-none leading-relaxed"
              />

              <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed pt-1 border-t border-zinc-800/80">
                Lege die .ass, die .ttf und das Video in denselben Ordner und führe den Befehl dort im Terminal aus. Die Schriftdatei im selben Ordner ist wichtig, sonst nimmt ffmpeg eine Ersatzschrift.
              </p>
            </div>

            {/* Einklappbare Vorschau-Tabelle */}
            <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl overflow-hidden">
              <button
                type="button"
                aria-expanded={isPreviewOpen}
                onClick={() => setIsPreviewOpen((prev) => !prev)}
                className="w-full min-h-[56px] px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-zinc-900 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-yellow-400"
              >
                <div className="flex items-baseline gap-3">
                  <span className="text-base font-semibold text-zinc-100">
                    Vorschau der generierten Events
                  </span>
                  <span className="text-xs text-zinc-400 tabular-nums">
                    {generated.previewEvents.length} Zeilen
                  </span>
                </div>
                <ChevronDown
                  className={`w-5 h-5 text-zinc-400 shrink-0 transition-transform duration-200 ${
                    isPreviewOpen ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

              {isPreviewOpen && (
                <div className="border-t border-zinc-800 max-h-[460px] overflow-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-zinc-950/95 sticky top-0 z-10 text-xs font-medium text-zinc-400 border-b border-zinc-800">
                      <tr>
                        <th className="py-3 px-4 w-28">Start</th>
                        <th className="py-3 px-4 w-28">Ende</th>
                        <th className="py-3 px-4">Text (Anton Blockschrift)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/70">
                      {generated.previewEvents.map((ev, index) => (
                        <tr
                          key={`${ev.start}-${ev.end}-${index}`}
                          className="hover:bg-zinc-800/40 transition-colors"
                        >
                          <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-zinc-400 whitespace-nowrap">
                            {ev.start}
                          </td>
                          <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-zinc-400 whitespace-nowrap">
                            {ev.end}
                          </td>
                          <td className="py-2.5 px-4 font-anton tracking-wide text-lg sm:text-xl text-white">
                            {ev.beforeWords.length > 0 && (
                              <span>{ev.beforeWords.join(' ')} </span>
                            )}
                            <span className="text-highlight font-bold">
                              {ev.currentWord}
                            </span>
                            {ev.afterWords.length > 0 && (
                              <span> {ev.afterWords.join(' ')}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        )}
      </main>

      {/* Footer mit Selbsttest-Badge */}
      <footer className="w-full max-w-4xl mx-auto px-4 sm:px-8 py-6 border-t border-zinc-900 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-zinc-500">
        <span>Läuft vollständig lokal im Browser · Keine Datenübertragung</span>
        <div
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-medium ${
            selfTest.passed
              ? 'bg-emerald-950/70 border-emerald-700/60 text-emerald-300'
              : 'bg-red-950/70 border-red-700/60 text-red-300'
          }`}
        >
          {selfTest.passed ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" aria-hidden="true" />
          )}
          <span>{selfTest.message}</span>
        </div>
      </footer>
    </div>
  );
}
