// Counter-ad context (step 1, no AI): French sector rules and the airing recommendation.

export const PARIS = 'Europe/Paris';

/** Legal notice the spot must read, by sector of the fictional brand (French law). */
export function sectorRules(sector: string): { rules: string[]; requiredLegal: string | null } {
  const rules = [
    'Comparative advertising (French Consumer Code L122-1): never name, imitate or disparage the competitor.',
  ];
  switch (sector) {
    case 'fast_food':
    case 'food_beverage':
      rules.push('Food and drink ads must carry one of the official health notices (mangerbouger.fr), read clearly.');
      return { rules, requiredLegal: 'Pour votre santé, évitez de manger trop gras, trop sucré, trop salé. www.mangerbouger.fr' };
    case 'telecom':
      rules.push('An advertised price or offer must state that conditions apply.');
      return { rules, requiredLegal: 'Offre soumise à conditions, détails sur le site.' };
    case 'retail':
      rules.push('A promotion must state its limits (dates or stock).');
      return { rules, requiredLegal: 'Offre valable dans la limite des stocks disponibles.' };
    default:
      return { rules, requiredLegal: null };
  }
}

export type Airing = { station: string; airedAt: Date | null };

/** Hour of the day in Paris, e.g. 7 for 07:xx. */
export const parisHour = (d: Date) =>
  Number(
    new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: PARIS })
      .formatToParts(d)
      .find((p) => p.type === 'hour')?.value,
  );

/**
 * Airing recommendation (specs/v4 step 6): air on the same stations and in the same time
 * slots as the competitor, the busiest first.
 */
export function airingRecommendation(airings: Airing[]) {
  const stations = new Map<string, number>();
  const slots = new Map<number, number>();
  for (const a of airings) {
    stations.set(a.station, (stations.get(a.station) ?? 0) + 1);
    if (a.airedAt) {
      const h = parisHour(a.airedAt);
      slots.set(h, (slots.get(h) ?? 0) + 1);
    }
  }
  const byCount = <K>(m: Map<K, number>) => [...m.entries()].sort((x, y) => y[1] - x[1]);
  const topSlots = byCount(slots).slice(0, 3);
  return {
    airings: airings.length,
    stations: byCount(stations).map(([station, count]) => ({ station, count })),
    slots: topSlots.map(([hour, count]) => ({ slot: `${String(hour).padStart(2, '0')}h–${String((hour + 1) % 24).padStart(2, '0')}h`, count })),
    rationale:
      airings.length === 0
        ? 'Pas d’historique du concurrent : diffuser sur la station où la pub a été entendue.'
        : `Le concurrent a été entendu ${airings.length} fois : se placer sur les mêmes stations et tranches horaires, juste après ses passages.`,
  };
}
