/* Calendrier officiel 2027. Sources : federalreserve.gov (communiqué du 12/11/2026), bls.gov/schedule/2027, bea.gov/news/schedule/next-year.
   À compléter une fois par an, vers décembre. Format : 'AAAA-MM-JJ'. L'heure de New York est convertie automatiquement. */
window.CALENDRIER = (() => {
  const l = (type, h, d) => d.split(' ').map(j => ({ type, h, j }));
  const ev = [
    ...l('fed', '14:00', '2027-01-27 2027-03-17 2027-04-28 2027-06-09 2027-07-28 2027-09-15 2027-11-17'),
    ...l('minutes', '14:00', '2026-12-30 2027-02-17'),
    ...l('cpi', '08:30', '2027-01-13 2027-02-11 2027-03-10 2027-04-13 2027-05-12 2027-06-10 2027-07-14 2027-08-11 2027-09-14 2027-10-14 2027-11-10 2027-12-10'),
    ...l('emploi', '08:30', '2027-01-08 2027-02-05 2027-03-05 2027-04-02 2027-05-07 2027-06-04 2027-07-02 2027-08-06 2027-09-03 2027-10-08 2027-11-05 2027-12-03'),
    ...l('pce', '08:30', '2026-12-23 2027-01-28 2027-02-25 2027-03-31 2027-04-29 2027-05-27 2027-06-25 2027-07-29 2027-08-25 2027-09-30 2027-10-28 2027-11-24 2027-12-22'),
    ...l('pib', '08:30', '2027-01-28 2027-04-29 2027-07-29 2027-10-28'),
  ];
  const T = {
    fed: ['Décision de la Fed sur les taux', 3, "Le rendez-vous le plus important. La surprise compte plus que la décision : si le marché attend déjà une hausse, son annonce seule fait peu bouger."],
    minutes: ['Compte rendu de la Fed', 1, 'Le détail des débats de la réunion précédente. Le ton peut faire bouger les taux.'],
    cpi: ['Inflation américaine (CPI)', 3, "Plus haute que prévu : la Fed durcit, les taux montent, c'est défavorable aux cryptos. Plus basse : l'inverse."],
    emploi: ['Emploi américain', 2, 'Un emploi très fort laisse la Fed libre de garder des taux élevés. Un emploi très faible fait craindre une récession.'],
    pce: ['Inflation PCE (celle que suit la Fed)', 2, 'Souvent anticipée grâce au CPI, donc moins de surprises.'],
    pib: ['Croissance américaine (PIB)', 1, 'Première estimation du trimestre. Effet généralement modéré sur les cryptos.'],
  };
  return ev.map(e => { const ete = e.j >= '2027-03-14' && e.j < '2027-11-07', [h, m] = e.h.split(':').map(Number), [a, mo, j] = e.j.split('-').map(Number);
    return { t: Date.UTC(a, mo - 1, j, h + (ete ? 4 : 5), m), nom: T[e.type][0], force: T[e.type][1], txt: T[e.type][2], type: e.type }; }).sort((a, b) => a.t - b.t);
})();
