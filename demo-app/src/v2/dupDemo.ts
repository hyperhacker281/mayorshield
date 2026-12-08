// Duplicity – placeholder for the prototype: several people ask about the same fact, shown as one stack with
// one reply for all. The e-mails and senders are invented (example.cz); the reply text and sources are the real
// published facts of Městys Stonařov (facts no. 19–21, 29–31, 35, 58). Later the grouping can come from the AI
// (same meaning, not only same words) – see GET /inbox/duplicates for today's text-based grouping.

export type DupMail = { name: string; email: string; ref: string; recv: string; subj: string; body: string };
export type DupSource = { n: number; title: string; url: string };
export type DupStack = {
  id: string;
  title: [string, string];
  sources: DupSource[];
  mails: DupMail[];
  reply: [string, string];
};

const VTE = "https://www.stonarov.cz/informace-k-vetrnemu-parku-vysocina";
const BUDGET = "https://www.stonarov.cz/rozpocet-mestyse-stonarova-na-rok-2026-schvaleny";
const INCOME = "https://www.stonarov.cz/odmena-pro-mestys-stonarov-za-umisteni-vetrnych-elektraren-odmena-pro-obcany";
const REFERENDUM = "https://www.stonarov.cz/vysledky-mistniho-referenda-a-dalsi-postup-obce";
const WASTE = "https://www.stonarov.cz/ozv-c-04-2023-o-mistnim-poplatku-za-obecni-system-odpadoveho-hospodarstvi";
const SIGN_CS = "\n\nS pozdravem\nÚřad městyse Stonařov";
const SIGN_EN = "\n\nKind regards\nStonařov Municipal Office";

const mail = (name: string, ref: string, recv: string, subj: string, text: string): DupMail => {
  const user = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(" ", ".");
  return { name, email: user + "@example.cz", ref: "106/2026/" + ref, recv: recv + ". 11. 2026", subj, body: "Dobrý den,\n\n" + text + "\n\n" + name };
};

export const DUP_STACKS: DupStack[] = [
  {
    id: "dup-payments",
    title: ["Platby investora větrného parku", "Payments by the wind farm investor"],
    sources: [{ n: 30, title: "Dosavadní platby investora", url: VTE }],
    mails: [
      mail("Martin Novák", "101", "9", "Kolik platí investor obci?", "žádám podle zákona 106/1999 Sb. o informaci, kolik peněz už městys dostal od investora větrného parku."),
      mail("Alena Černá", "107", "11", "Peníze od větrníků", "jaké peníze obec od firmy, která staví větrníky, dostává a za co? Žádám o informace podle zákona 106/1999 Sb."),
      mail("Josef Procházka", "113", "12", "Smlouva o spolupráci – platby", "prosím o informaci, jaké platby plynou městysi ze smlouvy o spolupráci s investorem VTE."),
      mail("Hana Malá", "119", "14", "Dostává někdo peníze bokem?", "slyšela jsem, že od investora jdou peníze bokem. Kolik obec od investora skutečně dostala?"),
    ],
    reply: [
      "Dobrý den,\n\nděkujeme za Váš dotaz k platbám investora větrného parku. Všechny dosavadní platby odpovídají Smlouvě o spolupráci: jednorázově 500 tis. Kč za podpis v roce 2023 a každoročně 20 tis. Kč + inflace na společenské a kulturní akce [1]. Další jednorázových 500 tis. Kč + inflace dostane městys při posunu povolovacího řízení [1]." + SIGN_CS,
      "Hello,\n\nthank you for your question about the wind farm investor's payments. All payments so far follow the Cooperation Agreement: a one-off CZK 500,000 for signing in 2023 and CZK 20,000 + inflation every year for social and cultural events [1]. The town will receive a further one-off CZK 500,000 + inflation when the permit procedure moves on [1]." + SIGN_EN,
    ],
  },
  {
    id: "dup-budget",
    title: ["Rozpočet městyse na rok 2026", "The town budget for 2026"],
    sources: [
      { n: 19, title: "Rozpočet 2026 – celkem", url: BUDGET },
      { n: 20, title: "Rozpočet 2026 – hlavní příjmy", url: BUDGET },
      { n: 21, title: "Rozpočet 2026 – hlavní výdaje", url: BUDGET },
    ],
    mails: [
      mail("Lenka Králová", "102", "9", "Rozpočet 2026", "žádám o informaci, jak velký je rozpočet městyse na rok 2026."),
      mail("David Pospíšil", "108", "11", "Na co obec v roce 2026 utratí peníze?", "podle zákona 106/1999 Sb. se ptám, kolik bude obec v roce 2026 hospodařit a co jsou největší výdaje."),
      mail("Zdeňka Marešová", "114", "13", "Příjmy a výdaje městyse", "prosím o přehled hlavních příjmů a výdajů městyse pro letošní rozpočet."),
      mail("Karel Svoboda", "120", "14", "Kolik jde na školu?", "kolik peněz z rozpočtu na rok 2026 dostane škola a jaký je rozpočet celkem?"),
    ],
    reply: [
      "Dobrý den,\n\nschválený rozpočet městyse na rok 2026 činí 46 984 052 Kč na straně příjmů i výdajů [1]. Hlavní příjmy jsou podíl na DPH 14 mil. Kč, daň z příjmů právnických osob 7,5 mil. Kč a investiční dotace SFŽP 7,98 mil. Kč [2]. Největší výdajovou položkou je základní a mateřská škola s 25,0 mil. Kč [3]." + SIGN_CS,
      "Hello,\n\nthe approved town budget for 2026 is CZK 46,984,052 on both the income and the spending side [1]. The main income is the share of VAT CZK 14 million, corporate income tax CZK 7.5 million and an investment grant from SFŽP CZK 7.98 million [2]. The largest spending item is the primary school and kindergarten with CZK 25.0 million [3]." + SIGN_EN,
    ],
  },
  {
    id: "dup-land",
    title: ["Kdo vlastní pozemky pod větrníky", "Who owns the land under the wind turbines"],
    sources: [{ n: 29, title: "Kdo vlastní pozemky pod VTE", url: VTE }],
    mails: [
      mail("Jiří Hájek", "103", "9", "Pozemky pod VTE", "žádám o informaci, komu patří pozemky, na kterých mají stát větrné elektrárny."),
      mail("Věra Šimková", "109", "11", "Vlastní zastupitelé pozemky pod větrníky?", "v obci se říká, že pozemky pod větrníky patří zastupitelům. Je to pravda? Žádám o informace podle zákona 106/1999 Sb."),
      mail("Pavel Kopecký", "115", "13", "Vlastníci pozemků – větrný park", "prosím o sdělení, kdo vlastní pozemky pod plánovanými větrnými elektrárnami a zda je některý z nich obecní."),
      mail("Marie Dušková", "121", "14", "Stojí větrník na obecním pozemku?", "stojí některá větrná elektrárna na pozemku obce nebo církve?"),
    ],
    reply: [
      "Dobrý den,\n\npozemky pod větrnými elektrárnami vlastní fyzické osoby; jen VTE č. 12 stojí na pozemku obce a VTE č. 7 na pozemku farnosti [1]. Žádný z pozemků pod VTE nevlastní zastupitel [1]." + SIGN_CS,
      "Hello,\n\nthe land under the wind turbines is owned by private persons; only turbine no. 12 stands on land of the town and turbine no. 7 on land of the parish [1]. None of the plots under the turbines is owned by a councillor [1]." + SIGN_EN,
    ],
  },
  {
    id: "dup-income",
    title: ["Kolik obec ročně dostane za větrníky", "What the town gets each year for the turbines"],
    sources: [{ n: 31, title: "Roční příjem z VTE", url: INCOME }],
    mails: [
      mail("Tomáš Růžička", "104", "10", "Roční příjem z větrníků", "žádám o informaci, kolik bude městys každý rok dostávat za větrné elektrárny."),
      mail("Ivana Benešová", "110", "11", "Odměna za VTE", "jaká bude roční odměna obce za umístění větrných elektráren? Žádám podle zákona 106/1999 Sb."),
      mail("Petr Vlček", "116", "13", "Peníze z provozu větrníků", "kolik peněz přinese obci jedna větrná elektrárna za rok provozu?"),
      mail("Jana Kolářová", "122", "14", "Příjmy z větrného parku", "prosím o odhad, kolik městys získá z větrného parku v prvním roce provozu."),
    ],
    reply: [
      "Dobrý den,\n\nza každou VTE dostane městys ročně 100 000 Kč za 1 MW instalovaného výkonu, tj. 620 000 Kč za VTE o 6,2 MW a 2 480 000 Kč za 4 VTE, navyšováno o inflaci [1]. K tomu zákonná platba 50 Kč za vyrobenou MWh, tj. 682 000 Kč na VTE [1]. Odhad městyse pro 1. rok provozu (předpoklad 2031) je cca 5,68 mil. Kč [1]." + SIGN_CS,
      "Hello,\n\nfor each turbine the town receives CZK 100,000 a year per 1 MW of installed power, i.e. CZK 620,000 for a 6.2 MW turbine and CZK 2,480,000 for 4 turbines, raised by inflation [1]. On top of that comes the legal payment of CZK 50 per MWh produced, i.e. CZK 682,000 per turbine [1]. The town estimates about CZK 5.68 million for the 1st year of operation (expected 2031) [1]." + SIGN_EN,
    ],
  },
  {
    id: "dup-referendum",
    title: ["Výsledky místního referenda", "Results of the local referendum"],
    sources: [{ n: 35, title: "Výsledky místního referenda", url: REFERENDUM }],
    mails: [
      mail("Lukáš Fiala", "105", "10", "Jak dopadlo referendum?", "žádám o informaci, jak dopadlo místní referendum o větrném parku."),
      mail("Eva Holubová", "111", "12", "Účast v referendu", "jaká byla účast v referendu a je jeho výsledek platný?"),
      mail("Roman Polák", "117", "13", "Počty hlasů v referendu", "prosím o přesné počty hlasů ANO a NE u obou otázek referenda."),
      mail("Simona Urbanová", "123", "14", "Je referendum závazné?", "je výsledek referenda o větrnících pro obec závazný? Žádám podle zákona 106/1999 Sb."),
    ],
    reply: [
      "Dobrý den,\n\nmístní referendum se konalo 3.–4. 10. 2025: 856 voličů, 584 platných hlasů, účast 69,5 %, referendum je platné [1]. Otázka 1: ANO 317, NE 253. Otázka 2: ANO 250, NE 316 [1]. Obě rozhodnutí jsou závazná [1]." + SIGN_CS,
      "Hello,\n\nthe local referendum took place on 3–4 Oct 2025: 856 voters, 584 valid votes, turnout 69.5 %, the referendum is valid [1]. Question 1: YES 317, NO 253. Question 2: YES 250, NO 316 [1]. Both decisions are binding [1]." + SIGN_EN,
    ],
  },
  {
    id: "dup-waste",
    title: ["Poplatek za odpad", "The waste fee"],
    sources: [{ n: 58, title: "Poplatek za odpad", url: WASTE }],
    mails: [
      mail("Jan Navrátil", "106", "10", "Kolik je poplatek za odpad?", "kolik se letos platí za odpad na jednoho člověka?"),
      mail("Petra Šebestová", "112", "12", "Poplatek za svoz odpadu", "žádám o informaci o výši poplatku za odpad a podle jaké vyhlášky se platí."),
      mail("Michal Sedláček", "118", "13", "Odpady – výše poplatku", "prosím o sdělení, kolik činí poplatek za komunální odpad na osobu a rok."),
      mail("Olga Vaňková", "124", "14", "Platí se za odpad víc?", "zdražil se poplatek za odpad? Kolik je teď a od kdy platí?"),
    ],
    reply: [
      "Dobrý den,\n\npoplatek za obecní systém odpadového hospodářství činí 840 Kč na osobu a rok [1]. Stanoví ho obecně závazná vyhláška č. 4/2023, účinná od 1. 1. 2024 [1]." + SIGN_CS,
      "Hello,\n\nthe fee for the municipal waste system is CZK 840 per person per year [1]. It is set by the generally binding ordinance no. 4/2023, in force since 1 Jan 2024 [1]." + SIGN_EN,
    ],
  },
];

export const DUP_MAIL_COUNT = DUP_STACKS.reduce((n, s) => n + s.mails.length, 0);
