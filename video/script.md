# Presentation video — script

Goal: a video cover letter for the **Senior Software Engineer** application at Audion.
The project is a demo, not a product: it exists to show how Jean-Bryce designs and builds a system.

Target length: **1:30** (hard limit 2:00).
Recorded voice-over: `video/voiceover.mp3` (ElevenLabs, 89.5 s), timed with Whisper (`video/voiceover_words.json`); silences and the spot inserted in `video/timeline.py`. Planned pace was **~3.3 words per second**, measured on the Panora video (ElevenLabs voice: "Je candidate au poste de Founding Senior Full Stack Engineer chez Panora." = 12 words in 3.6 s), plus short silences between paragraphs.
Voice-over is in French (lines quoted as spoken).

| # | Part | Time | Duration |
| --- | --- | --- | --- |
| 1 | Intro | 0:00 – 0:11 | 11 s |
| 2 | The demo | 0:11 – 0:24 | 13 s |
| 3 | Architecture (animated diagram) | 0:24 – 0:52 | 28 s |
| 4 | Demo (incl. 3 s of the spot) | 0:52 – 1:25.5 | 33.5 s |
| 5 | Closing | 1:25.5 – 1:36 | 10.5 s |
| 6 | CV | 1:36 – 1:43 | 7.5 s |
| | **Total (recorded voice, `out/audion-candidature.mp4`)** | | **1:43** |

---

Key message of parts 1–2:
- introduce myself and apply for the Senior Software Engineer position;
- I built a project around Audion's sector (audio advertising) to show my skills, especially how to integrate AI agents into a project;
- it is a demo, not a product meant for production or real users: see it as a cover letter;
- Audion is not only radio: radio is simply the data source chosen for the example, to work on real data.

## 1. Intro — 11 s (37 words)

> Bonjour, je suis Jean-Bryce Beirnaert, et je candidate au poste de Senior Software Engineer chez Audion. Pour vous montrer mes compétences, notamment l'intégration d'agents IA dans un projet, j'ai construit un projet autour de votre secteur.

Screen (like the Panora intro): title card "Candidature · Senior Software Engineer" / "Jean-Bryce Beirnaert" / "Démo : des agents IA pour la publicité audio"; then the key words appear on the voice ("intégrer des agents IA", "votre secteur").

## 2. The demo — 15 s (50 words)

> Ce n'est pas un produit, c'est une démo : voyez-la comme une lettre de motivation. Pour avoir de vraies données, j'ai pris l'exemple de la radio : des agents IA y repèrent les pubs, les analysent et préparent des spots de publicité pour le client, basés sur les données de ses concurrents.

Screen: "Pas un produit · une démo" then "= ma lettre de motivation"; then three cards appearing on the voice — "Radio · source de données" → "Agents IA" (repèrent · analysent) → "Spot pour le client" (basé sur ses concurrents).

## 3. Architecture — 34 s (100 words)

Animated diagram rendered by `video/render_diagram.py` (Panora pipeline, adapted): services laid out along the data flow; each call or piece of data travels as a labelled packet from service to service. Times are clip seconds, planned until the voiceover is recorded.

| Time | Voice-over | Diagram |
| --- | --- | --- |
| 0.3 | La radio arrive en direct, ou rejouée depuis un enregistrement, dans Ingest, un service en Go. | Radio (NRJ · RTL · Skyrock, live) streams into Ingest, and Garage replays a recording into Ingest ("enregistrement"); a waveform plays above. |
| 5.8 | Il la découpe en tranches de trente secondes ; un classifieur Python écarte la musique. | The waveform is cut into 30 s slices; Ingest ⇄ Classifier: one slice comes back "musique · écartée" (greyed), the next "parole · gardée" (green). |
| 10.8 | La parole est stockée, puis mise en file d'attente : des workers la transcrivent, mot par mot. | Ingest → Garage (chunk.mp3), `POST /chunks` → Core API. Inside the "Core API" frame (API → Redis · BullMQ → Worker): jobs (station colours) pile up in the queue, the worker takes them one by one (a progress bar per worker), a second worker joins (×2); for each job Garage → Worker (chunk.mp3), Worker ⇄ Voxtral, "mots horodatés" → PostgreSQL. |
| 16.4 | Les agents Mastra détectent la pub, l'analysent, décident de riposter et produisent le spot. | Core API ⇄ Mastra: Détecteur, Analyste, Veille, Riposte light up one by one; calls to LLM · TTS; callbacks "pub détectée", "riposter". |
| 21.0 | Ils n'écrivent jamais en base : seul le Core API le fait, et pousse tout en direct à l'écran. | "spot prêt" → Core API; badge "aucun accès à la base" on Mastra; Core API → PostgreSQL (red writes); SSE → Interface; "validé" comes back from the human. |
| 27.1 | Le chat, lui, interroge le marché via un serveur MCP en lecture seule. | Interface → Core API "question" → Mastra (Chat chip) → MCP server "tool call" → Core API `GET /read` → data back → "réponse" → SSE to the Interface. |
| 31.3 | Chaque appel est tracé dans Langfuse. | Mastra → Langfuse traces. |

Simplification on screen: agent calls are drawn from Core API (the worker is the same NestJS code base and also starts detection passes).

## 4. Demo — 41.5 s

Rendered by `video/render_demo.py` from real screenshots (`video/shots/`, edit list in `video/demo_shots.py`): virtual camera (pans, zooms), boxes that fade after 2.5 s, spotlight, a cursor, a scene label. Session: recordings of 30/11/2026 (NRJ · RTL · Skyrock, 11:36–13:46) replayed at ×100, persona Panier Volta, autopilot on — 110 ads, 51 brands, 36 watch decisions. The riposte was asked from the chat (the watch agent proposed none, see the fingerprint bug). Langfuse screenshots were taken by Jean-Bryce in his own browser.

| Time | Voice-over | Screen |
| --- | --- | --- |
| 0.2 | Sur Skyrock, la pub Carrefour pour ses chocolats Ferrero est repérée et surlignée. | Écoute · Skyrock: the Carrefour ad highlighted in the transcript. |
| 4.2 | Le tableau de bord montre qui occupe le marché : 110 pubs et 51 marques en deux heures de radio. | Dashboard: KPI row (110 diffusions, 51 marques, 48:01), then share of voice of "Distribution · votre marché". |
| 9.6 | L'agent de veille trie : Boulanger, hors cible ; E.Leclerc, à surveiller. | Ripostes page: Boulanger "Laissée passer", E.Leclerc "À surveiller". |
| 13.6 | Le chat interroge le marché via six outils MCP, chiffres à l'appui. | Chat question on share of voice → 6 MCP tool calls → answer per brand and station. |
| 17.8 | Je lui demande une riposte à Carrefour : le directeur de création écrit, le critique fait réécrire. | Chat "Prépare une riposte à la dernière pub Carrefour" → live control room (Directeur de création, Critique). |
| 22.4 | Je l'ouvre : angle, script, avis du critique, plan média… *(3 s of the real spot)* …et je valide. | Cursor clicks "Voir la riposte" in the chat → riposte panel: angle, script, critic red then green, spot player, media plan, cursor clicks "Valider" (simulated), then "Langfuse ↗". |
| 33.8 | Chaque étape est tracée dans Langfuse, | Langfuse trace: the 6 research tools with their "why", then `check_script` with the SSML. |
| 37.6 | et la qualité est mesurée : 96 % des pubs détectées. | Coulisses: détection P/R 90 % / 96 % and the evals list (cost per audio hour not emphasised). |

## 5. Closing — 9 s of voice + 1 s hold

> Le code orchestre, l'IA analyse et l'humain décide. Ce que vous cherchez, j'aime le construire. Je serais ravi d'en discuter avec vous et de poursuivre le processus de recrutement. Merci !

Screen (`render_titles.py`, part H, adapted from Panora):
1. On the voice: three columns with a dot — "Le code orchestre" (blue) · "L'IA analyse" (violet) · "L'humain décide" (green); they stay until the CV.
2. Below, line by line: "Ce que vous cherchez," / "j'aime le construire." (violet) / "Je serais ravi d'en discuter avec vous" / "et de poursuivre le processus de recrutement." / "Merci !" (green).
3. A short hold on "Merci !" (~1 s), then a cross-fade to the CV.

No "Vidéo réalisée avec l'IA" mention, neither in voice nor on screen.

## 6. CV — 7 s

Cross-fade (0.5 s) to the CV page, music only. Left of the CV, centred in that space: "Curriculum vitae" / "Jean-Bryce Beirnaert" / "Senior Software Engineer" / LinkedIn / github.com/jb-pro-beirnaert/audion-demo. CV to be provided (`video/cv_page1.png`, the Panora CV is a placeholder).
