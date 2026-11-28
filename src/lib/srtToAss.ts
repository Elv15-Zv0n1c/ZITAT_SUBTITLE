export interface SrtBlock {
  startCs: number;
  endCs: number;
  words: string[];
}

export interface PreviewEvent {
  start: string;
  end: string;
  beforeWords: string[];
  currentWord: string;
  afterWords: string[];
}

export interface GeneratedAssResult {
  assContent: string;
  dialogueLines: string[];
  previewEvents: PreviewEvent[];
}

export interface SelfTestResult {
  passed: boolean;
  message: string;
}

/**
 * Parst einen SRT-Zeitstempel ("HH:MM:SS,mmm" oder "HH:MM:SS.mmm")
 * in gerundete Hundertstelsekunden.
 */
export function parseSrtTimeToCentiseconds(timeStr: string): number {
  const match = timeStr.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!match) {
    throw new Error(`Ungültiges Zeitformat gefunden: "${timeStr.trim()}"`);
  }

  const hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const seconds = parseInt(match[3], 10);
  const msRaw = match[4].padEnd(3, '0').slice(0, 3);
  const milliseconds = parseInt(msRaw, 10);

  if (minutes > 59 || seconds > 59) {
    throw new Error(`Ungültiger Zeitwert gefunden: "${timeStr.trim()}"`);
  }

  const totalMs = (((hours * 60 + minutes) * 60 + seconds) * 1000) + milliseconds;
  return Math.round(totalMs / 10);
}

/**
 * Formatiert Hundertstelsekunden exakt als H:MM:SS.cc (z.B. 0:00:03.20).
 */
export function formatCentisecondsToAssTime(totalCs: number): string {
  const cs = Math.max(0, Math.round(totalCs));
  const centis = cs % 100;
  const totalSeconds = Math.floor(cs / 100);
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);

  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  const cc = String(centis).padStart(2, '0');
  return `${hours}:${mm}:${ss}.${cc}`;
}

/**
 * Parst eine SRT-Datei (UTF-8, BOM entfernt, CRLF & LF unterstützt) in strukturierte Blöcke.
 */
export function parseSrtContent(rawText: string): SrtBlock[] {
  if (!rawText || typeof rawText !== 'string') {
    throw new Error('Die Datei ist leer oder konnte nicht gelesen werden.');
  }

  const cleanText = rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();

  if (!cleanText) {
    throw new Error('Die hochgeladene .srt-Datei ist leer.');
  }

  const rawBlocks = cleanText.split(/\n\s*\n/);
  const parsedBlocks: SrtBlock[] = [];

  for (let bIdx = 0; bIdx < rawBlocks.length; bIdx++) {
    const lines = rawBlocks[bIdx]
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (lines.length === 0) continue;

    let timeLineIndex = -1;
    for (let i = 0; i < Math.min(lines.length, 2); i++) {
      if (lines[i].includes('-->')) {
        timeLineIndex = i;
        break;
      }
    }

    if (timeLineIndex === -1) {
      throw new Error(
        `Block ${bIdx + 1} konnte nicht geparst werden (keine gültige Zeitzeile mit "-->" gefunden).`
      );
    }

    const timeParts = lines[timeLineIndex].split('-->');
    if (timeParts.length !== 2) {
      throw new Error(
        `Ungültige Zeitzeile in Block ${bIdx + 1}: "${lines[timeLineIndex]}"`
      );
    }

    const startCs = parseSrtTimeToCentiseconds(timeParts[0]);
    const endCs = parseSrtTimeToCentiseconds(timeParts[1]);

    if (endCs < startCs) {
      throw new Error(
        `Endzeit liegt vor Startzeit in Block ${bIdx + 1}.`
      );
    }

    const textLines = lines.slice(timeLineIndex + 1);
    if (textLines.length === 0) {
      throw new Error(`Block ${bIdx + 1} enthält keinen Untertiteltext.`);
    }

    const joinedUpperText = textLines
      .join(' ')
      .toUpperCase()
      .replace(/[.,]+(?=\s|$)/g, '');
    const words = joinedUpperText.split(/\s+/).filter((w) => w.length > 0);

    if (words.length === 0) {
      throw new Error(`Block ${bIdx + 1} enthält keine Wörter.`);
    }

    parsedBlocks.push({
      startCs,
      endCs,
      words,
    });
  }

  if (parsedBlocks.length === 0) {
    throw new Error('Es wurden keine verwertbaren Untertitelblöcke in der Datei gefunden.');
  }

  return parsedBlocks;
}

/**
 * Erzeugt die komplette ASS-Datei (UTF-8, LF) sowie die Event-Liste für die Vorschau.
 */
export function generateAssFromBlocks(
  blocks: SrtBlock[],
  videoName: string
): GeneratedAssResult {
  const safeTitleName = (videoName || 'Video').trim() || 'Video';

  const headerLines = [
    '[Script Info]',
    `Title: ${safeTitleName} - Blockschrift mit Wort-Hervorhebung`,
    'ScriptType: v4.00+',
    'PlayResX: 1080',
    'PlayResY: 1920',
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Block,Anton,120,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,0,0,0,0,100,100,1,0,1,10,4,2,60,60,440,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const dialogueLines: string[] = [];
  const previewEvents: PreviewEvent[] = [];

  for (const block of blocks) {
    const { startCs, endCs, words } = block;
    const durationCs = endCs - startCs;

    const weights = words.map((word) => word.length + 2);
    const totalWeight = weights.reduce((acc, w) => acc + w, 0);

    const boundaries = new Array<number>(words.length + 1);
    boundaries[0] = startCs;
    boundaries[words.length] = endCs;

    let cumulativeWeight = 0;
    for (let i = 1; i < words.length; i++) {
      cumulativeWeight += weights[i - 1];
      boundaries[i] =
        startCs + Math.round((durationCs * cumulativeWeight) / totalWeight);
    }

    for (let i = 0; i < words.length; i++) {
      const wordStartFormatted = formatCentisecondsToAssTime(boundaries[i]);
      const wordEndFormatted = formatCentisecondsToAssTime(boundaries[i + 1]);

      const beforeWords = words.slice(0, i);
      const currentWord = words[i];
      const afterWords = words.slice(i + 1);

      let assText = '{\\c&H00FFFFFF&}';
      if (beforeWords.length > 0) {
        assText += beforeWords.join(' ') + ' ';
      }
      assText += `{\\c&H001FD2FF&}${currentWord}{\\c&H00FFFFFF&}`;
      if (afterWords.length > 0) {
        assText += ' ' + afterWords.join(' ');
      }

      const line = `Dialogue: 0,${wordStartFormatted},${wordEndFormatted},Block,,0000,0000,0000,,${assText}`;
      dialogueLines.push(line);

      previewEvents.push({
        start: wordStartFormatted,
        end: wordEndFormatted,
        beforeWords,
        currentWord,
        afterWords,
      });
    }
  }

  const assContent = [...headerLines, ...dialogueLines].join('\n') + '\n';

  return {
    assContent,
    dialogueLines,
    previewEvents,
  };
}

/**
 * Erzeugt den einzeiligen FFmpeg-Terminal-Befehl im exakten Zielformat.
 */
export function buildFfmpegCommand(videoName: string): string {
  const safeName = (videoName || 'Video').trim() || 'Video';
  const assFilename = `${safeName}_Blockschrift.ass`;
  const lowerName = safeName.toLowerCase();
  return `ffmpeg -i ${safeName}.mp4 -vf "ass=${assFilename}:fontsdir=." -c:v libx264 -crf 16 -preset slow -c:a copy ${lowerName}_text.mp4`;
}

/**
 * Führt den verpflichtenden Selbsttest gegen das Abnahmebeispiel aus.
 */
export function runSelfTest(): SelfTestResult {
  const sampleSrt = [
    '1',
    '00:00:03,200 --> 00:00:05,200',
    'Der Vogel kämpft sich aus dem Ei',
  ].join('\n');

  const expectedLine1 =
    'Dialogue: 0,0:00:03.20,0:00:03.45,Block,,0000,0000,0000,,{\\c&H00FFFFFF&}{\\c&H001FD2FF&}DER{\\c&H00FFFFFF&} VOGEL KÄMPFT SICH AUS DEM EI';
  const expectedLine2 =
    'Dialogue: 0,0:00:03.45,0:00:03.80,Block,,0000,0000,0000,,{\\c&H00FFFFFF&}DER {\\c&H001FD2FF&}VOGEL{\\c&H00FFFFFF&} KÄMPFT SICH AUS DEM EI';
  const expectedEnd = '0:00:05.20';

  try {
    const blocks = parseSrtContent(sampleSrt);
    const { dialogueLines, previewEvents, assContent } = generateAssFromBlocks(
      blocks,
      'Vogel'
    );

    const line1Ok = dialogueLines[0] === expectedLine1;
    const line2Ok = dialogueLines[1] === expectedLine2;
    const lastEndOk =
      previewEvents.length > 0 &&
      previewEvents[previewEvents.length - 1].end === expectedEnd;
    const lfOnlyOk = !assContent.includes('\r');

    if (line1Ok && line2Ok && lastEndOk && lfOnlyOk) {
      return { passed: true, message: 'Selbsttest OK' };
    }
    return { passed: false, message: 'Selbsttest Abweichung' };
  } catch (err) {
    return {
      passed: false,
      message: err instanceof Error ? err.message : 'Selbsttest Fehler',
    };
  }
}
