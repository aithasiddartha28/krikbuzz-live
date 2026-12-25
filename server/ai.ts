import { GoogleGenAI } from '@google/genai';
import type { BallEvent, InningsScorecard, MatchDetail } from '../shared/types.ts';

const GEMINI_MODEL = 'gemini-helium';

let cachedClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedClient;
}

// Fast deterministic guardrail for unambiguous severe abuse, slurs, or threats
const HARD_ABUSE_PATTERNS: RegExp[] = [
  /\b(fuck\s*you|f\*ck\s*you|motherfucker|asshole|bastard|bitch|cunt|whore|slut|retard|faggot|nigger|chutiya|madarchod|behenchod|bhosdike|harami|kamina)\b/i,
  /\b(kill\s+yourself|go\s+die|i\s+will\s+kill|hope\s+you\s+die|burn\s+in\s+hell|shoot\s+you)\b/i,
  /\b(piece\s+of\s+shit|stupid\s+idiot|dumb\s+fuck|shut\s+the\s+fuck\s+up|go\s+to\s+hell)\b/i,
];

let activeCommentaryCalls = 0;
const MAX_CONCURRENT_COMMENTARY = 3;
let geminiCooldownUntil = 0;

function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /429|rate limit|quota|resource_exhausted|too many requests/i.test(msg);
}

function recordGeminiError(err: unknown): void {
  if (isRateLimitError(err) || /timeout|timed out/i.test(err instanceof Error ? err.message : String(err))) {
    // Pause outbound Gemini calls for 10 minutes after a 429/timeout so hot paths stay instant
    geminiCooldownUntil = Date.now() + 10 * 60 * 1000;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * M6(a): Generates a punchy 1-line AI commentary strictly from the ball data only.
 * Never blocks the live feed — called asynchronously after the ball has already been broadcast.
 */
export async function generateBallCommentary(ball: BallEvent): Promise<string | null> {
  const ai = getAiClient();
  if (!ai) return null;
  if (Date.now() < geminiCooldownUntil) return null;
  if (activeCommentaryCalls >= MAX_CONCURRENT_COMMENTARY) return null;

  activeCommentaryCalls += 1;
  try {
    const ballFact = {
      over: ball.overLabel,
      battingTeam: ball.battingTeam,
      bowler: ball.bowler,
      batter: ball.batter,
      batsmanRuns: ball.batsmanRuns,
      extraType: ball.extraType,
      extraRuns: ball.extraRuns,
      totalBallRuns: ball.runs,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
      dismissedBatter: ball.dismissedBatter,
      scoreAfterBall: `${ball.totalRuns}/${ball.totalWickets}`,
      oversAfterBall: ball.oversDisplay,
    };

    const interaction = await withTimeout(
      ai.interactions.create({
        model: GEMINI_MODEL,
        system_instruction:
          'You are a lively live cricket TV commentator. Write exactly ONE crisp, vivid sentence (max 22 words) describing ONLY the ball event in the provided JSON. Never invent player history, shot speeds, distances, or stats not in the JSON. Plain text only, no quotes, no markdown.',
        input: JSON.stringify(ballFact),
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
      4500,
      'AI commentary'
    );

    const line = (interaction.output_text || '').replace(/\s+/g, ' ').trim();
    if (!line || line.length < 8) return null;
    return line.slice(0, 220);
  } catch (err) {
    recordGeminiError(err);
    console.warn('[AI Commentary] Failed:', err instanceof Error ? err.message : String(err));
    return null;
  } finally {
    activeCommentaryCalls = Math.max(0, activeCommentaryCalls - 1);
  }
}

/**
 * M5: Moderates fan chat messages to block abuse, hate speech, threats, harassment, or profanity.
 * Returns { allowed: boolean, reason: string }.
 */
export async function moderateChatMessage(text: string): Promise<{ allowed: boolean; reason: string }> {
  const cleaned = text.trim();
  for (const pattern of HARD_ABUSE_PATTERNS) {
    if (pattern.test(cleaned)) {
      return {
        allowed: false,
        reason: 'Abusive language, profanity, or threats are not permitted in fan chat.',
      };
    }
  }

  const ai = getAiClient();
  if (!ai || Date.now() < geminiCooldownUntil) {
    // Secondary heuristic if API key is absent or in rate-limit cooldown
    if (/\b(idiot|moron|loser|trash|scum|garbage|pathetic|hate\s+you|stupid)\b/i.test(cleaned)) {
      return {
        allowed: false,
        reason: 'Insulting or abusive messages are blocked by chat moderation.',
      };
    }
    return { allowed: true, reason: 'ok' };
  }

  try {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: GEMINI_MODEL,
        system_instruction:
          'You are a strict live sports chat moderator. Allow normal enthusiastic cricket banter, team cheering, and tactical debate. Block abuse, personal insults, profanity, slurs, harassment, hate speech, threats, or toxic attacks (even in Hinglish or obfuscated spelling). Return JSON only.',
        input: `Evaluate this fan chat message: ${JSON.stringify(cleaned)}`,
        generation_config: { thinking_level: 'minimal' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              allowed: { type: 'boolean', description: 'True if clean sports banter, false if abusive/toxic/profane.' },
              reason: { type: 'string', description: 'Short plain-language reason if blocked, or "ok" if allowed.' },
            },
            required: ['allowed', 'reason'],
          },
        },
        store: false,
      }),
      3500,
      'AI moderation'
    );

    const raw = (interaction.output_text || '').trim();
    const parsed = JSON.parse(raw) as { allowed?: boolean; reason?: string };
    if (typeof parsed.allowed === 'boolean') {
      return {
        allowed: parsed.allowed,
        reason: parsed.reason || (parsed.allowed ? 'ok' : 'Blocked by moderation policy.'),
      };
    }
    return { allowed: true, reason: 'ok' };
  } catch (err) {
    recordGeminiError(err);
    console.warn('[AI Moderation] Fallback check after error:', err instanceof Error ? err.message : String(err));
    if (/\b(idiot|moron|loser|trash|scum|garbage|pathetic|stupid)\b/i.test(cleaned)) {
      return {
        allowed: false,
        reason: 'Insulting or abusive messages are blocked by chat moderation.',
      };
    }
    return { allowed: true, reason: 'ok' };
  }
}

/**
 * Strictly grounded deterministic Q&A over live SQLite-backed MatchDetail.
 * Used automatically whenever Gemini hits its Free Tier daily rate limit (429) or is unavailable,
 * ensuring accurate answers from stored match records without ever inventing stats.
 */
function answerMatchQuestionFromData(question: string, match: MatchDetail): string {
  const q = question.toLowerCase().trim();
  const currentInn =
    match.innings.find((inn) => inn.innings === match.currentInnings) ||
    match.innings[match.innings.length - 1] ||
    null;

  const allBatters = match.innings.flatMap((inn) =>
    inn.batters.map((b) => ({
      ...b,
      innings: inn.innings,
      team: inn.battingTeam,
    }))
  );
  const allBowlers = match.innings.flatMap((inn) =>
    inn.bowlers.map((bw) => ({
      ...bw,
      innings: inn.innings,
      team: inn.bowlingTeam,
    }))
  );

  // Explicit refusal for common out-of-scope historical/external cricket trivia
  if (
    /\b(2011|2015|2019|2023|1983|2007|world\s*cup|ipl\s*history|career|century\s*count|all[- ]time|weather|rain|forecast|age|salary|who\s+will\s+win|predict\s+winner|icc\s+rank)\b/i.test(
      q
    )
  ) {
    return 'I cannot answer that because the stored live match data does not include that information.';
  }

  // Player-specific lookup by exact name match from live match data
  const matchedBatter = allBatters.find(
    (b) => q.includes(b.name.toLowerCase()) || q.includes(b.name.toLowerCase().split(' ').pop() || '___')
  );
  const matchedBowler = allBowlers.find(
    (bw) => q.includes(bw.name.toLowerCase()) || q.includes(bw.name.toLowerCase().split(' ').pop() || '___')
  );
  if (
    matchedBatter &&
    /\b(how\s+many|score|runs|balls|strike\s*rate|out|batting|doing|stats)\b/i.test(q) &&
    !/\b(top\s+scorer|highest|best\s+bowling)\b/i.test(q)
  ) {
    const status = matchedBatter.isOut ? matchedBatter.dismissal : 'not out';
    return `${matchedBatter.name} (${matchedBatter.team}, Innings ${matchedBatter.innings}) has scored ${matchedBatter.runs} runs off ${matchedBatter.balls} balls (${matchedBatter.fours} fours, ${matchedBatter.sixes} sixes, SR ${matchedBatter.strikeRate.toFixed(1)}) and is currently ${status}.`;
  }
  if (
    matchedBowler &&
    /\b(wickets|bowling|figures|economy|overs|conceded|doing|stats)\b/i.test(q) &&
    !/\b(best\s+bowling|top\s+wicket)\b/i.test(q)
  ) {
    return `${matchedBowler.name} (${matchedBowler.team}, Innings ${matchedBowler.innings}) has figures of ${matchedBowler.wickets}/${matchedBowler.runs} in ${matchedBowler.overs} overs (economy ${matchedBowler.economy.toFixed(2)}).`;
  }

  // Top scorer / highest individual score
  if (/\b(top\s*scorer|highest\s*score|most\s*runs|leading\s*batter|leading\s*run|best\s*batter)\b/i.test(q)) {
    const top = [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
    if (!top || top.runs === 0) {
      return `No batter has scored runs yet in ${match.title} (${match.battingTeam} ${match.scoreSummary.runs}/${match.scoreSummary.wickets} in ${match.scoreSummary.oversDisplay} overs).`;
    }
    const status = top.isOut ? top.dismissal : 'not out';
    return `${top.name} (${top.team}) is the top scorer with ${top.runs} runs off ${top.balls} balls (${top.fours} fours, ${top.sixes} sixes, SR ${top.strikeRate.toFixed(1)}), ${status}.`;
  }

  // Best bowling figures / top wicket taker
  if (/\b(best\s*bowling|bowling\s*figures|most\s*wickets|top\s*bowler|leading\s*wicket|top\s*wicket)\b/i.test(q)) {
    const top = [...allBowlers].sort(
      (a, b) => b.wickets - a.wickets || a.runs - b.runs || a.economy - b.economy
    )[0];
    if (!top || top.overs === '0.0') {
      return `No bowling figures are recorded yet in ${match.title}.`;
    }
    return `${top.name} (${top.team}) has the best bowling figures with ${top.wickets}/${top.runs} in ${top.overs} overs (economy ${top.economy.toFixed(2)}).`;
  }

  // Current run rate / required run rate / target / score
  if (/\b(run\s*rate|crr|rrr|required\s*rate|target|need|chase|current\s*score|score)\b/i.test(q)) {
    const s = match.scoreSummary;
    let reply = `${match.battingTeam} are ${s.runs}/${s.wickets} after ${s.oversDisplay} overs with a current run rate of ${s.runRate.toFixed(2)}.`;
    if (match.currentInnings === 2 && match.target !== null && s.runsNeeded !== null && s.ballsRemaining !== null) {
      reply += ` They need ${s.runsNeeded} runs from ${s.ballsRemaining} balls to chase ${match.target}${s.requiredRunRate !== null ? ` (required run rate ${s.requiredRunRate.toFixed(2)})` : ''}.`;
    }
    return reply;
  }

  // Last over / recent over
  if (/\b(last\s*over|previous\s*over|recent\s*over|this\s*over|latest\s*over)\b/i.test(q)) {
    if (currentInn && currentInn.overs.length > 0) {
      const completed = [...currentInn.overs].filter((o) => o.completed);
      const targetOver = completed.length > 0 ? completed[completed.length - 1] : currentInn.overs[currentInn.overs.length - 1];
      const ballsInOver = match.recentBalls
        .filter((b) => b.innings === currentInn.innings && b.over === targetOver.over)
        .sort((a, b) => a.seq - b.seq);
      const ballSeq =
        ballsInOver.length > 0
          ? ` Balls: ${ballsInOver.map((b) => (b.isWicket ? 'W' : b.extraType === 'wide' ? 'Wd' : b.extraType === 'noball' ? 'Nb' : String(b.runs))).join(', ')}.`
          : '';
      return `In Over ${targetOver.over} (${currentInn.battingTeam}), ${targetOver.runs} run${targetOver.runs === 1 ? '' : 's'} and ${targetOver.wickets} wicket${targetOver.wickets === 1 ? '' : 's'} were recorded.${ballSeq}`;
    }
    return `No overs have been bowled yet in ${match.title}.`;
  }

  // Current batters / crease
  if (/\b(crease|striker|non[- ]striker|batting\s+now|current\s+batter|at\s+the\s+crease|on\s+strike)\b/i.test(q)) {
    const striker = currentInn?.batters.find((b) => b.isStriker);
    const nonStriker = currentInn?.batters.find((b) => b.isNonStriker);
    if (striker || nonStriker) {
      const parts: string[] = [];
      if (striker) parts.push(`${striker.name} is on strike with ${striker.runs} (${striker.balls})`);
      if (nonStriker) parts.push(`${nonStriker.name} is at the non-striker's end with ${nonStriker.runs} (${nonStriker.balls})`);
      return `${parts.join(' and ')}.`;
    }
  }

  // Extras
  if (/\b(extra|extras|wide|wides|no\s*ball|noball|bye|byes|leg\s*bye)\b/i.test(q) && currentInn) {
    const ex = currentInn.extras;
    return `${currentInn.battingTeam} have ${ex.total} extras in Innings ${currentInn.innings} (${ex.wides} wides, ${ex.noBalls} no-balls, ${ex.byes} byes, ${ex.legByes} leg-byes).`;
  }

  // Fall of wickets / dismissals
  if (/\b(wicket|wickets|out|dismissed|fall\s*of\s*wicket|fow)\b/i.test(q) && currentInn) {
    if (currentInn.fallOfWickets.length === 0) {
      return `No wickets have fallen yet in Innings ${currentInn.innings} (${currentInn.battingTeam} ${currentInn.runs}/${currentInn.wickets}).`;
    }
    const latest = currentInn.fallOfWickets.slice(-3);
    const list = latest.map((w) => `${w.wicketNumber}-${w.score} (${w.batter}, ${w.overLabel} ov)`).join('; ');
    return `Innings ${currentInn.innings} has lost ${currentInn.wickets} wicket${currentInn.wickets === 1 ? '' : 's'}. Recent fall of wickets: ${list}.`;
  }

  // Match details (venue, toss, teams, status, result)
  if (/\b(venue|stadium|where|toss|won|winner|result|status|teams|playing|format)\b/i.test(q)) {
    const base = `${match.title} (${match.format}) is being played at ${match.venue}. Toss: ${match.toss}.`;
    return match.resultText
      ? `${base} Result: ${match.resultText}.`
      : `${base} Current score: ${match.battingTeam} ${match.scoreSummary.runs}/${match.scoreSummary.wickets} (${match.scoreSummary.oversDisplay} ov, RR ${match.scoreSummary.runRate.toFixed(2)}).`;
  }

  // Sixes / fours
  if (/\b(six|sixes|four|fours|boundaries|boundary)\b/i.test(q) && currentInn) {
    const totalFours = currentInn.batters.reduce((sum, b) => sum + b.fours, 0);
    const totalSixes = currentInn.batters.reduce((sum, b) => sum + b.sixes, 0);
    return `${currentInn.battingTeam} have hit ${totalFours} fours and ${totalSixes} sixes in Innings ${currentInn.innings}.`;
  }

  return 'I cannot answer that because the stored live match data does not include that information.';
}

/**
 * M6(b): "Ask the match" — strictly grounded in stored match data, never inventing numbers,
 * and explicitly refusing anything the stored match data cannot answer.
 */
export async function answerMatchQuestion(question: string, match: MatchDetail): Promise<string> {
  const ai = getAiClient();
  if (!ai || Date.now() < geminiCooldownUntil) {
    return answerMatchQuestionFromData(question, match);
  }

  // Build exact, compact ground-truth snapshot from SQLite-backed MatchDetail
  const allBatters = match.innings.flatMap((inn) =>
    inn.batters.map((b) => ({
      innings: inn.innings,
      team: inn.battingTeam,
      name: b.name,
      runs: b.runs,
      balls: b.balls,
      fours: b.fours,
      sixes: b.sixes,
      strikeRate: b.strikeRate,
      status: b.isOut ? b.dismissal : 'not out',
    }))
  );

  const allBowlers = match.innings.flatMap((inn) =>
    inn.bowlers.map((bw) => ({
      innings: inn.innings,
      team: inn.bowlingTeam,
      name: bw.name,
      overs: bw.overs,
      maidens: bw.maidens,
      runsConceded: bw.runs,
      wickets: bw.wickets,
      economy: bw.economy,
    }))
  );

  const topScorer = [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] || null;
  const topWicketTaker = [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)[0] || null;

  const groundTruth = {
    match: {
      id: match.id,
      title: match.title,
      format: match.format,
      venue: match.venue,
      teams: [match.team1, match.team2],
      oversPerInnings: match.oversPerInnings,
      toss: match.toss,
      status: match.status,
      cycle: match.cycle,
      currentInnings: match.currentInnings,
      battingTeam: match.battingTeam,
      bowlingTeam: match.bowlingTeam,
      target: match.target,
      resultText: match.resultText,
    },
    currentScoreboard: match.scoreSummary,
    leaders: {
      topScorer: topScorer && topScorer.runs > 0 ? topScorer : null,
      topWicketTaker: topWicketTaker && topWicketTaker.wickets > 0 ? topWicketTaker : null,
    },
    innings: match.innings.map((inn) => ({
      innings: inn.innings,
      battingTeam: inn.battingTeam,
      bowlingTeam: inn.bowlingTeam,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: inn.oversDisplay,
      runRate: inn.runRate,
      extras: inn.extras,
      batters: inn.batters.map((b) => ({
        name: b.name,
        runs: b.runs,
        balls: b.balls,
        fours: b.fours,
        sixes: b.sixes,
        sr: b.strikeRate,
        status: b.isOut ? b.dismissal : b.isStriker ? 'not out (striker)' : b.isNonStriker ? 'not out (non-striker)' : 'not out',
      })),
      bowlers: inn.bowlers.map((bw) => ({
        name: bw.name,
        overs: bw.overs,
        maidens: bw.maidens,
        runs: bw.runs,
        wickets: bw.wickets,
        economy: bw.economy,
      })),
      fallOfWickets: inn.fallOfWickets,
      overByOver: inn.overs.map((o) => ({
        over: o.over,
        runs: o.runs,
        wickets: o.wickets,
        bucket: o.bucket,
        completed: o.completed,
      })),
    })),
    recentBalls: match.recentBalls.slice(0, 12).map((b) => ({
      seq: b.seq,
      over: b.overLabel,
      bowler: b.bowler,
      batter: b.batter,
      runs: b.runs,
      extraType: b.extraType,
      isWicket: b.isWicket,
      wicketType: b.wicketType,
      score: `${b.totalRuns}/${b.totalWickets}`,
    })),
  };

  try {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: GEMINI_MODEL,
        system_instruction: [
          'You are the grounded Match Data Assistant for Krikbuzz Live.',
          'STRICT GROUNDING RULES:',
          '1. Answer ONLY using facts and exact numbers present in the MATCH_DATA_JSON provided by the user.',
          '2. NEVER invent, estimate, extrapolate, or recall outside cricket knowledge (no career stats, no historical matches, no weather, no player ages, no predictions of who will win, no players not listed in MATCH_DATA_JSON).',
          '3. If the question asks for information not contained in MATCH_DATA_JSON (or asks about a player/stat with no data yet), clearly refuse in 1-2 polite sentences: e.g., "I cannot answer that because the stored live match data does not include that information."',
          '4. Keep answers direct, factual, and concise (1-3 sentences) with exact figures from MATCH_DATA_JSON.',
        ].join('\n'),
        input: `MATCH_DATA_JSON:\n${JSON.stringify(groundTruth)}\n\nFAN_QUESTION:\n${question.trim()}`,
        generation_config: { thinking_level: 'low' },
        store: false,
      }),
      5000,
      'AI ask-match'
    );

    const answer = (interaction.output_text || '').trim();
    if (!answer) {
      return answerMatchQuestionFromData(question, match);
    }
    return answer;
  } catch (err) {
    recordGeminiError(err);
    console.warn('[AI AskMatch] Using grounded live-data fallback:', err instanceof Error ? err.message : String(err));
    return answerMatchQuestionFromData(question, match);
  }
}

/**
 * G2: Generates an AI innings summary with 3 grounded highlights when an innings ends.
 */
export async function generateInningsSummary(params: {
  matchTitle: string;
  scorecard: InningsScorecard;
  target: number | null;
}): Promise<{ summary: string; highlights: string[] } | null> {
  const ai = getAiClient();
  const { matchTitle, scorecard, target } = params;

  const topBatters = [...scorecard.batters].sort((a, b) => b.runs - a.runs).slice(0, 3);
  const topBowlers = [...scorecard.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs).slice(0, 3);
  const bestOver = [...scorecard.overs].sort((a, b) => b.runs - a.runs)[0] || null;

  const fallbackSummary = {
    summary: `${scorecard.battingTeam} finished Innings ${scorecard.innings} at ${scorecard.runs}/${scorecard.wickets} in ${scorecard.oversDisplay} overs (RR ${scorecard.runRate.toFixed(2)}).`,
    highlights: [
      topBatters[0]
        ? `${topBatters[0].name} led the batting with ${topBatters[0].runs} off ${topBatters[0].balls} balls (${topBatters[0].fours} fours, ${topBatters[0].sixes} sixes).`
        : `${scorecard.battingTeam} posted ${scorecard.runs} runs at ${scorecard.runRate.toFixed(2)} per over.`,
      topBowlers[0]
        ? `${topBowlers[0].name} topped the bowling figures with ${topBowlers[0].wickets}/${topBowlers[0].runs} in ${topBowlers[0].overs} overs.`
        : `${scorecard.bowlingTeam} claimed ${scorecard.wickets} wickets across ${scorecard.oversDisplay} overs.`,
      bestOver
        ? `Over ${bestOver.over} was the biggest of the innings, yielding ${bestOver.runs} runs${bestOver.wickets > 0 ? ` and ${bestOver.wickets} wicket(s)` : ''}.`
        : `Extras contributed ${scorecard.extras.total} runs to the total.`,
    ],
  };

  if (!ai || Date.now() < geminiCooldownUntil) return fallbackSummary;

  try {
    const payload = {
      matchTitle,
      innings: scorecard.innings,
      battingTeam: scorecard.battingTeam,
      bowlingTeam: scorecard.bowlingTeam,
      total: `${scorecard.runs}/${scorecard.wickets}`,
      overs: scorecard.oversDisplay,
      runRate: scorecard.runRate,
      target,
      extras: scorecard.extras,
      topBatters: topBatters.map((b) => ({ name: b.name, runs: b.runs, balls: b.balls, fours: b.fours, sixes: b.sixes })),
      topBowlers: topBowlers.map((bw) => ({ name: bw.name, overs: bw.overs, runs: bw.runs, wickets: bw.wickets, econ: bw.economy })),
      biggestOver: bestOver ? { over: bestOver.over, runs: bestOver.runs, wickets: bestOver.wickets } : null,
      fallOfWicketsCount: scorecard.fallOfWickets.length,
    };

    const interaction = await withTimeout(
      ai.interactions.create({
        model: GEMINI_MODEL,
        system_instruction:
          'You are a cricket broadcast desk editor. Summarize this completed innings using ONLY the numbers and names in the JSON. Return a JSON object with a concise 1-2 sentence "summary" and an array of exactly 3 crisp "highlights" strings.',
        input: JSON.stringify(payload),
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string', description: '1-2 sentence grounded innings wrap-up.' },
              highlights: {
                type: 'array',
                items: { type: 'string' },
                description: 'Exactly 3 factual highlights from the innings data.',
              },
            },
            required: ['summary', 'highlights'],
          },
        },
        store: false,
      }),
      5000,
      'AI innings summary'
    );

    const parsed = JSON.parse((interaction.output_text || '').trim()) as {
      summary?: string;
      highlights?: string[];
    };
    if (parsed.summary && Array.isArray(parsed.highlights) && parsed.highlights.length >= 3) {
      return {
        summary: parsed.summary.trim(),
        highlights: parsed.highlights.slice(0, 3).map((h) => h.trim()),
      };
    }
    return fallbackSummary;
  } catch (err) {
    recordGeminiError(err);
    console.warn('[AI Innings Summary] Using deterministic summary fallback:', err instanceof Error ? err.message : String(err));
    return fallbackSummary;
  }
}
