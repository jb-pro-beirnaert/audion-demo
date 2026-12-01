import type { NodeId } from './controlRoom'

// What each agent is, what it may do and why it is built that way (control room, V10).

export type AgentCard = {
  icon: string
  /** Mastra agent id (model shown from GET /agents/catalog). */
  mastraId: string | null
  kind: 'single' | 'loop' | 'code' | 'human'
  name: string
  role: string
  tools: string[]
  guardrails: string[]
  why: string
}

type Cards = Record<NodeId, AgentCard>

const fr: Cards = {
  detector: {
    icon: '📡',
    mastraId: 'ad-detector',
    kind: 'single',
    name: 'Détecteur',
    role: 'Relit la transcription de chaque station par fenêtres et repère où commencent et finissent les pubs.',
    tools: [],
    guardrails: ['Sortie validée par un schéma', 'Transcription traitée comme donnée, jamais comme instruction', 'Les empreintes audio évitent de le rappeler sur une pub déjà connue'],
    why: 'Un seul appel, volontairement : il tourne sur chaque fenêtre de chaque station. Une boucle multiplierait coût et latence sans gain mesuré (P 90 % / R 96 %).',
  },
  analyst: {
    icon: '🔍',
    mastraId: 'ad-analyst',
    kind: 'single',
    name: 'Analyste',
    role: 'Décrit chaque pub fermée : marque, annonceur, secteur, message, offre, cible.',
    tools: [],
    guardrails: ['Sortie validée par un schéma', 'Une seule analyse par pub', 'Les rediffusions reconnues par empreinte copient l’analyse sans IA'],
    why: 'Un seul appel : une pub = une description. Mesuré à 93 % sur la marque, 96 % sur le secteur.',
  },
  watch: {
    icon: '🛰️',
    mastraId: 'watch-agent',
    kind: 'loop',
    name: 'Veille',
    role: 'Pour chaque pub d’un concurrent surveillé, décide s’il faut riposter, laisser passer ou attendre.',
    tools: ['Passages du concurrent aujourd’hui', 'Part de voix du secteur', 'Ripostes déjà faites et budget', 'Décider'],
    guardrails: ['Règles en code avant lui : budget du jour, 30 min entre deux ripostes au même concurrent', 'Une décision à la fois (file d’attente)', '8 étapes max', 'La riposte attend toujours votre validation'],
    why: 'Un agent : la décision dépend du contexte (répétition, offre, budget, ce qu’on a déjà fait), qu’il va chercher lui-même.',
  },
  riposte: {
    icon: '🎬',
    mastraId: 'counter-ad-riposte',
    kind: 'loop',
    name: 'Directeur de création',
    role: 'Écrit la contre-pub : enquête, angle, texte, vérifications, avis du critique, plan média, spot.',
    tools: ['Transcription', 'Passages du concurrent', 'Part de voix', 'Pubs du secteur', 'Profil de la marque', 'Angles déjà essayés', 'Vérifier le texte', 'Mesurer la voix', 'Demander au critique', 'Plan média', 'Livrer le spot'],
    guardrails: ['20 étapes, 3 relectures, 4 mesures, 3 livraisons max', 'Plafond de tokens', 'La livraison revérifie tout : un texte non conforme n’arrive jamais à l’humain', 'Les outils d’enquête ne répondent qu’une fois'],
    why: 'Un agent : écrire un bon spot demande d’explorer, d’essayer, de mesurer et de corriger. Mesuré : mieux noté que la chaîne fixe (4,17 vs 3,83), pour ~3× les tokens.',
  },
  critic: {
    icon: '🧐',
    mastraId: 'counter-ad-critic',
    kind: 'single',
    name: 'Critique',
    role: 'Note le texte (clarté, accroche, angle), vérifie qu’il ne dénigre pas le concurrent, donne des notes de réécriture.',
    tools: [],
    guardrails: ['Appelé par le directeur de création, 3 fois max', 'Vérifications automatiques en plus de son avis'],
    why: 'Un regard séparé de celui qui écrit : le directeur de création ne peut pas livrer sans son avis sur le texte exact.',
  },
  voice: {
    icon: '🎙️',
    mastraId: null,
    kind: 'code',
    name: 'Voix',
    role: 'Synthèse vocale (Google Neural2), durée mesurée, mixage avec la musique, spot de la durée exacte.',
    tools: [],
    guardrails: ['Voix de synthèse standard, jamais de clonage', 'Cache : un texte validé n’est synthétisé qu’une fois'],
    why: 'Pas d’IA générative ici : du code et un fournisseur derrière une interface.',
  },
  human: {
    icon: '🧑',
    mastraId: null,
    kind: 'human',
    name: 'Vous',
    role: 'Écoutez, validez, refusez, retouchez le texte ou changez d’angle ; téléchargez le spot et le brief.',
    tools: [],
    guardrails: ['Rien n’est diffusé par la plateforme', 'Chaque décision est dans le journal d’audit'],
    why: 'La plateforme analyse et propose ; la décision et la diffusion restent à l’annonceur.',
  },
  chat: {
    icon: '💬',
    mastraId: 'chat-agent',
    kind: 'loop',
    name: 'Chat',
    role: 'Répond aux questions sur le marché publicitaire ; peut lancer une riposte si vous le demandez.',
    tools: ['Chercher des pubs', 'Part de voix', 'Historique d’un annonceur', 'Transcription d’une pub', 'Lancer une riposte'],
    guardrails: ['Outils de lecture en lecture seule (serveur MCP)', 'Seule action : lancer une riposte, via core-api, validée ensuite par vous', '8 étapes max'],
    why: 'Un agent : une question peut demander plusieurs lectures croisées, choisies selon la question.',
  },
}

const en: Cards = {
  detector: { ...fr.detector, name: 'Detector', role: 'Rereads each station’s transcript by windows and finds where ads start and end.', guardrails: ['Output validated by a schema', 'Transcript handled as data, never as instructions', 'Audio fingerprints avoid calling it on a known ad'], why: 'A single call, on purpose: it runs on every window of every station. A loop would multiply cost and latency with no measured gain (P 90 % / R 96 %).' },
  analyst: { ...fr.analyst, name: 'Analyst', role: 'Describes each closed ad: brand, advertiser, sector, message, offer, target.', guardrails: ['Output validated by a schema', 'One analysis per ad', 'Replays recognised by fingerprint copy the analysis without AI'], why: 'A single call: one ad = one description. Measured at 93 % on brand, 96 % on sector.' },
  watch: { ...fr.watch, name: 'Watch', role: 'For each ad of a watched competitor, decides to riposte, let it go or wait.', tools: ['Competitor airings today', 'Sector share of voice', 'Ripostes made and budget', 'Decide'], guardrails: ['Code rules before it: daily budget, 30 min between two ripostes to the same competitor', 'One decision at a time (queue)', '8 steps max', 'A riposte always waits for your approval'], why: 'An agent: the decision depends on context (repetition, offer, budget, what was already done), which it looks up itself.' },
  riposte: { ...fr.riposte, name: 'Creative director', role: 'Writes the counter-ad: research, angle, script, checks, critic, media plan, spot.', tools: ['Transcript', 'Competitor airings', 'Share of voice', 'Sector ads', 'Brand profile', 'Angles tried', 'Check the script', 'Measure the voice', 'Ask the critic', 'Media plan', 'Deliver the spot'], guardrails: ['20 steps, 3 reviews, 4 measurements, 3 deliveries max', 'Token cap', 'Delivery re-checks everything: a failing script never reaches the human', 'Research tools answer once'], why: 'An agent: writing a good spot takes exploring, trying, measuring and fixing. Measured: better judged than the fixed chain (4.17 vs 3.83), for ~3× the tokens.' },
  critic: { ...fr.critic, name: 'Critic', role: 'Scores the script (clarity, hook, angle), checks it does not disparage the competitor, gives rewrite notes.', guardrails: ['Called by the creative director, 3 times max', 'Automatic checks on top of its opinion'], why: 'A view separate from the writer’s: the creative director cannot deliver without its opinion on the exact script.' },
  voice: { ...fr.voice, name: 'Voice', role: 'Speech synthesis (Google Neural2), measured duration, music mix, a spot of the exact length.', guardrails: ['Standard synthetic voices, never cloning', 'Cache: an approved script is synthesised once'], why: 'No generative AI here: code and a provider behind an interface.' },
  human: { ...fr.human, name: 'You', role: 'Listen, approve, reject, edit the script or change the angle; download the spot and the brief.', guardrails: ['Nothing is aired by the platform', 'Every decision is in the audit log'], why: 'The platform analyses and proposes; deciding and airing stay with the advertiser.' },
  chat: { ...fr.chat, name: 'Chat', role: 'Answers questions on the ad market; can start a riposte when you ask.', tools: ['Search ads', 'Share of voice', 'Advertiser history', 'Ad transcript', 'Start a riposte'], guardrails: ['Read tools are read-only (MCP server)', 'Only action: start a riposte, through core-api, approved by you afterwards', '8 steps max'], why: 'An agent: a question may need several cross readings, chosen per question.' },
}

export const agentCards = (lang: 'fr' | 'en') => (lang === 'fr' ? fr : en)
