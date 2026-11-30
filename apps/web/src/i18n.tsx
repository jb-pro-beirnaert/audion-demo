import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

// Interface strings in French and English. Audio-derived text (transcript, cues) stays French.

const fr = {
  appTitle: 'Audion — détection des pubs radio',
  tagline: 'La radio écoutée par des agents : les pubs surlignées au moment où on les entend.',
  control: 'Pilotage de la démo',
  running: 'En cours',
  pause: 'Pause',
  resume: 'Reprendre',
  reset: 'Réinitialiser',
  speed: 'Vitesse',
  collection: 'Enregistrements du',
  stations: 'Stations',
  start: 'Lancer',
  clock: 'Horloge',
  preparing: 'préparation…',
  adsShort: 'pubs',
  stop: 'Stop',
  listen: 'Écouter',
  listenLive: 'Écouter en direct',
  delayHint: 'Lecture avec ~45 s de différé sur le traitement.',
  musicZone: 'musique, non transcrite',
  sessionDeleted: 'Cette session a été réinitialisée.',
  status_paused: 'En pause',
  source: 'Source',
  uploadTab: 'Déposer un fichier',
  recordingsTab: 'Enregistrements (direct simulé)',
  chooseFile: 'Choisir un fichier audio',
  dropHint: 'MP3, WAV, M4A… ou glissez-le ici',
  station: 'Station',
  stationPlaceholder: 'ex. nrj',
  startUpload: 'Envoyer et analyser',
  uploading: 'Envoi…',
  pickRecording: 'Choisir un enregistrement',
  noRecordings: 'Aucun enregistrement dans Garage (bucket recordings).',
  analyse: 'Analyser',
  history: 'Sessions récentes',
  noSession: 'Choisissez une source pour commencer.',
  status_pending: 'En attente',
  status_processing: 'En cours',
  status_done: 'Terminé',
  status_failed: 'Échec',
  progress: 'Transcription',
  chunks: 'segments',
  cost: 'Coût estimé',
  transcript: 'Transcription',
  transcriptEmpty: 'La transcription arrive au fil des segments de 30 s.',
  ads: 'Pubs détectées',
  adsEmpty: 'Aucune pub détectée pour l’instant.',
  ad: 'Pub',
  open: 'en cours',
  closed: 'terminée',
  confidence: 'confiance',
  followPlayback: 'Suivre la lecture',
  language: 'Langue',
  error: 'Erreur',
}

const en: typeof fr = {
  appTitle: 'Audion — radio ad detection',
  tagline: 'Radio listened to by agents: ads highlighted the moment you hear them.',
  control: 'Demo control',
  running: 'Running',
  pause: 'Pause',
  resume: 'Resume',
  reset: 'Reset',
  speed: 'Speed',
  collection: 'Recordings of',
  stations: 'Stations',
  start: 'Start',
  clock: 'Clock',
  preparing: 'preparing…',
  adsShort: 'ads',
  stop: 'Stop',
  listen: 'Listen',
  listenLive: 'Listen live',
  delayHint: 'Playback runs ~45 s behind processing.',
  musicZone: 'music, not transcribed',
  sessionDeleted: 'This session was reset.',
  status_paused: 'Paused',
  source: 'Source',
  uploadTab: 'Upload a file',
  recordingsTab: 'Recordings (simulated live)',
  chooseFile: 'Choose an audio file',
  dropHint: 'MP3, WAV, M4A… or drop it here',
  station: 'Station',
  stationPlaceholder: 'e.g. nrj',
  startUpload: 'Upload and analyse',
  uploading: 'Uploading…',
  pickRecording: 'Choose a recording',
  noRecordings: 'No recording in Garage (recordings bucket).',
  analyse: 'Analyse',
  history: 'Recent sessions',
  noSession: 'Pick a source to start.',
  status_pending: 'Pending',
  status_processing: 'Processing',
  status_done: 'Done',
  status_failed: 'Failed',
  progress: 'Transcription',
  chunks: 'chunks',
  cost: 'Estimated cost',
  transcript: 'Transcript',
  transcriptEmpty: 'The transcript arrives 30 s chunk by chunk.',
  ads: 'Detected ads',
  adsEmpty: 'No ad detected yet.',
  ad: 'Ad',
  open: 'running',
  closed: 'finished',
  confidence: 'confidence',
  followPlayback: 'Follow playback',
  language: 'Language',
  error: 'Error',
}

export type Lang = 'fr' | 'en'
export type Messages = typeof fr
const messages: Record<Lang, Messages> = { fr, en }

const STORAGE_KEY = 'audion.lang'

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'fr' || saved === 'en') return saved
  } catch {
    // storage unavailable: default below
  }
  return 'fr'
}

const I18n = createContext<{ lang: Lang; t: Messages; setLang: (l: Lang) => void }>({
  lang: 'fr',
  t: fr,
  setLang: () => {},
})

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(initialLang)
  useEffect(() => {
    document.documentElement.lang = lang
    try {
      localStorage.setItem(STORAGE_KEY, lang)
    } catch {
      // ignore
    }
  }, [lang])
  return <I18n.Provider value={{ lang, t: messages[lang], setLang }}>{children}</I18n.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export const useI18n = () => useContext(I18n)
