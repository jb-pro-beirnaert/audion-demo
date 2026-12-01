"""Edit decision list of the demo clip (render_demo.py), timed on the recorded voice.

Clip time = video time - tl.D[0]; from the Whisper word times, clip time = raw voice - 50.3 until the
spot (raw 74.5), raw - 47.3 after it (3 s of spot inserted). Session: recordings of 30/11/2026
(NRJ · RTL · SKYROCK, 11:36–13:46) replayed at ×100, persona Panier Volta, autopilot on.

 0.2  « Sur Skyrock, la pub Carrefour pour ses chocolats Ferrero est repérée et surlignée. »
 4.1  « Le tableau de bord montre qui occupe le marché : 110 pubs et 51 marques en deux heures de radio. »
 8.9  « L'agent de veille trie : Boulanger, hors cible ; E.Leclerc, à surveiller. »
12.8  « Le chat interroge le marché via six outils MCP, chiffres à l'appui. »
16.2  « Je lui demande une riposte à Carrefour : le directeur de création écrit, le critique fait réécrire. »
20.6  « Je l'ouvre : angle, script, avis du critique, plan média… »
24.2  (3 s of the riposte spot)
27.5  « …et je valide. »
28.3  « Chaque étape est tracée dans Langfuse, et la qualité est mesurée : 96 % des pubs détectées. »
"""

import timeline as tl

ACCENT = (234, 88, 12)
RED = (220, 38, 38)
GREEN = (22, 163, 74)
AI_COL = (124, 58, 237)

DURATION = tl.D[1] - tl.D[0]
SPOT = ("audio/spot_carrefour.mp3", tl.SPOT_AT - tl.D[0], tl.SPOT_LEN)   # (file in shots/, clip time, length)

Q1 = [f"chat_q1/{n}" for n in
      ["01_typed.png"] * 3 + ["02_t002.png", "03_t004.png", "04_t006.png", "05_t008.png", "06_t010.png"]
      + ["07_final.png"] * 9]
ROOM = [f"room/{i:03d}.png" for i in range(4, 20)]

# cam: [(t, cx, cy, zoom)] in source pixels, t relative to the shot start; zoom 1 = full 1920 px width.
# notes: ("box", t_abs, rect, colour, spotlight) | ("cursor", t_abs_start, (x0, y0), (x1, y1), t_abs_click)
SHOTS_SPEC = [
    dict(t=(0.0, 4.0), src="ecoute_sky.png", label="Écoute · Skyrock",
         cam=[(0.0, 960, 540, 1.0), (1.3, 900, 560, 1.3)],
         notes=[("box", 1.0, (450, 385, 1205, 622), ACCENT, True)]),
    dict(t=(4.0, 8.8), src="dashboard.png", label="Tableau de bord",
         cam=[(0.0, 960, 540, 1.0), (0.9, 830, 760, 1.2), (1.8, 830, 760, 1.2), (2.3, 1140, 560, 1.15)],
         notes=[("box", 5.0, (392, 660, 1269, 892), ACCENT, True),
                ("box", 6.0, (380, 508, 1892, 589), ACCENT, True)]),
    dict(t=(8.8, 12.7), src="ripostes_after.png", label="Agent de veille · Panier Volta",
         cam=[(0.0, 960, 540, 1.0), (0.7, 1140, 800, 1.3)],
         notes=[("box", 10.0, (385, 724, 1893, 812), ACCENT, True),
                ("box", 11.3, (385, 926, 1893, 1014), AI_COL, True)]),
    dict(t=(12.7, 16.1), seq=Q1, label="Chat · serveur MCP",
         cam=[(0.0, 1500, 700, 1.25), (1.1, 1660, 740, 1.6)],
         notes=[("box", 13.9, (1462, 488, 1852, 712), AI_COL, False),
                ("box", 15.0, (1462, 718, 1852, 995), ACCENT, True)]),
    dict(t=(16.1, 17.6), src="chat_q2/05_final.png", label="Chat · riposte demandée",
         cam=[(0.0, 1660, 600, 1.6)],
         notes=[("box", 16.3, (1462, 532, 1852, 656), ACCENT, True)]),
    dict(t=(17.6, 20.4), seq=ROOM, label="Salle de contrôle · en direct",
         cam=[(0.0, 980, 720, 1.25), (2.6, 1100, 720, 1.4)],
         notes=[("box", 17.9, (1118, 542, 1308, 645), ACCENT, False),
                ("box", 19.3, (1002, 815, 1192, 918), RED, False)]),
    dict(t=(20.4, 21.4), src="chat_q2/05_final.png", label="Ouvrir la riposte",
         cam=[(0.0, 1660, 600, 1.6)],
         notes=[("cursor", 20.45, (1700, 760), (1520, 567), 21.0),
                ("box", 21.05, (1476, 557, 1564, 577), ACCENT, False)]),
    dict(t=(21.4, 28.3), src="riposte_panel.png", label="Riposte · face à Carrefour",
         cam=[(0.0, 1270, 400, 1.4), (0.8, 1270, 400, 1.4), (1.1, 690, 520, 1.4), (1.7, 690, 520, 1.4),
              (2.0, 1270, 780, 1.45), (6.15, 1270, 780, 1.45), (6.55, 760, 330, 1.4)],
         notes=[("box", 21.5, (1009, 150, 1533, 305), ACCENT, True),        # angle
                ("box", 22.0, (1009, 352, 1533, 515), ACCENT, True),        # script
                ("box", 22.55, (418, 288, 975, 356), RED, True),            # critic: rework
                ("box", 22.95, (418, 641, 975, 725), GREEN, True),          # critic: validated
                ("box", 23.45, (1009, 806, 1533, 905), ACCENT, True),       # media plan
                ("box", 24.15, (1009, 672, 1533, 722), ACCENT, True),       # the spot plays
                ("cursor", 26.7, (1300, 1010), (1058, 936), 27.45),
                ("box", 27.55, (1009, 918, 1110, 954), GREEN, False),       # "Valider"
                ("cursor", 27.75, (1058, 936), (740, 160), 28.15),
                ("box", 28.2, (699, 150, 781, 170), AI_COL, False)]),       # "Langfuse ↗"
    # Langfuse: screenshots taken by Jean-Bryce in his own browser (sign-in blocked in automation)
    dict(t=(28.3, 29.9), src="langfuse/research.png", label="Langfuse · trace de la riposte",
         cam=[(0.0, 960, 540, 1.0), (0.7, 1250, 600, 1.25)],
         notes=[("box", 28.6, (752, 413, 1906, 811), AI_COL, True)]),
    dict(t=(29.9, 31.1), src="langfuse/check.png", label="Langfuse · trace de la riposte",
         cam=[(0.0, 1100, 560, 1.15), (0.8, 1300, 580, 1.3)],
         notes=[("box", 30.1, (752, 499, 1906, 662), AI_COL, True)]),
    dict(t=(31.1, DURATION), src="coulisses.png", label="Coulisses · évals",
         cam=[(0.0, 960, 560, 1.0), (1.0, 1100, 620, 1.12)],
         notes=[("box", 31.25, (381, 523, 749, 624), GREEN, True),
                ("box", 32.3, (1310, 655, 1890, 765), GREEN, True)]),
]
