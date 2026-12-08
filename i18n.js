/* Czech and English for the interface. A fixed dictionary: no model and no translation service.

   The app is written in English. In Czech mode every piece of interface text is looked up here
   after a page is drawn. Text that comes from Facebook or from a user sits inside elements
   marked data-notr and is never touched. Sentences with numbers in them are written in both
   languages where they are built, with L(english, czech). */
'use strict';

const I18N = {
  lang: (() => { try { return localStorage.getItem('cs_lang') === 'en' ? 'en' : 'cs'; } catch { return 'cs'; } })(),
  missing: new Set(),
};
const L = (en, cs) => (I18N.lang === 'cs' ? cs : en);
/* Czech has three plural forms: 1 účet, 2 účty, 5 účtů. */
const plural = (n, one, few, many) => `${Number(n || 0).toLocaleString(I18N.lang === 'cs' ? 'cs-CZ' : 'en-GB')} ${I18N.lang === 'cs'
  ? (n === 1 ? one[1] : n >= 2 && n <= 4 ? few : many) : (n === 1 ? one[0] : one[2])}`;
const P = {     // [english singular, czech singular, english plural], czech 2-4, czech 5+
  account: n => plural(n, ['account', 'účet', 'accounts'], 'účty', 'účtů'),
  item: n => plural(n, ['item', 'položka', 'items'], 'položky', 'položek'),
  flag: n => plural(n, ['flagged item', 'označená položka', 'flagged items'], 'označené položky', 'označených položek'),
  day: n => plural(n, ['day', 'den', 'days'], 'dny', 'dní'),
  passage: n => plural(n, ['passage', 'pasáž', 'passages'], 'pasáže', 'pasáží'),
  entry: n => plural(n, ['entry', 'záznam', 'entries'], 'záznamy', 'záznamů'),
};

const CS = {
  // ---- sign-in and shell
  // ---- Act 106 part (the Form 106 screens themselves are in English only)
  'Facebook': 'Facebook', 'Act 106 requests': 'Žádosti podle zákona 106', 'Review queue': 'Fronta k posouzení',
  'Upload PDF': 'Nahrát PDF', 'Trusted sources': 'Důvěryhodné zdroje', 'Debug': 'Ladění',
  'Facebook data': 'Data z Facebooku', 'Act 106 data': 'Data žádostí 106', 'connected': 'připojeno',
  'not reachable': 'nedostupné', 'database not reachable': 'databáze je nedostupná',
  'Form 106 server is not running': 'server Form 106 neběží',
  'Start both apps with ./start.sh in the project folder.': 'Spusťte obě aplikace příkazem ./start.sh ve složce projektu.',
  'Sign in to review what is being said about your municipality.': 'Přihlaste se a podívejte se, co se píše o vaší obci.',
  'Mock data': 'Ukázková data', 'Try with mock data': 'Vyzkoušet s ukázkovými daty', 'Delete mock data': 'Smazat ukázková data',
  'A made-up town with posts, flags, alerts and evidence, for showing every screen. It is kept in its own town with its own accounts: deleting it never touches real data.': 'Vymyšlené město s příspěvky, označeními, upozorněními a důkazy, aby šla předvést každá obrazovka. Je vedené jako samostatné město s vlastními účty: jeho smazání se nikdy nedotkne skutečných dat.',
  'Delete all mock data? Only the made-up town is deleted; real data stays.': 'Smazat všechna ukázková data? Smaže se jen vymyšlené město; skutečná data zůstanou.',
  'Preparing the mock town, about half a minute…': 'Připravuji ukázkové město, asi půl minuty…', 'Deleting…': 'Mažu…',
  'Mock data deleted. Real data was not touched.': 'Ukázková data jsou smazaná. Skutečných dat se to nedotklo.',
  'Set CIVSHIELD_DEMO_PASSWORD (in team.env or .env) before loading mock data.': 'Před nahráním ukázkových dat nastavte CIVSHIELD_DEMO_PASSWORD (v team.env nebo .env).',
  'Demo data': 'Ukázková data', 'Load demo data': 'Nahrát ukázková data', 'Remove demo data': 'Odstranit ukázková data',
  'The demo town is not loaded. The database holds no made-up posts.': 'Ukázkové město není nahrané. V databázi nejsou žádné vymyšlené příspěvky.',
  'Made-up posts for showing the app. Removing them leaves accounts and anything fetched from real pages untouched.': 'Vymyšlené příspěvky pro předvedení aplikace. Odstraněním se nezmění účty ani nic, co bylo načteno ze skutečných stránek.',
  'Remove the demo data? Accounts and real pages stay.': 'Odstranit ukázková data? Účty a skutečné stránky zůstanou.',
  'Loading, about half a minute…': 'Nahrávám, asi půl minuty…', 'Removing…': 'Odstraňuji…',
  'Demo data loaded. Sign in to see it.': 'Ukázková data jsou nahraná. Přihlaste se a uvidíte je.', 'Demo data removed.': 'Ukázková data jsou odstraněná.',
  'The demo town has no mayor account yet. Set CIVSHIELD_DEMO_PASSWORD in .env first.': 'Ukázkové město zatím nemá účet starosty. Nejprve nastavte CIVSHIELD_DEMO_PASSWORD v souboru .env.',
  'Today': 'Dnes', 'Yesterday': 'Včera', 'Last 7 days': 'Posledních 7 dní', 'Last 30 days': 'Posledních 30 dní', 'Everything': 'Vše',
  'Each group and page as it looks on Facebook: its posts, and the comments under every post.': 'Každá skupina a stránka tak, jak vypadá na Facebooku: její příspěvky a komentáře pod každým z nich.',
  'All groups and pages': 'Všechny skupiny a stránky', 'new': 'nové', 'new post': 'nový příspěvek', 'Details': 'Podrobnosti', 'Demo page': 'Ukázková stránka',
  'Open on Facebook': 'Otevřít na Facebooku', 'Nothing in this period.': 'V tomto období nic.', 'Nothing new in this period.': 'V tomto období nic nového.',
  'Show everything': 'Zobrazit vše', 'No posts have been fetched yet.': 'Zatím nebyly načteny žádné příspěvky.', 'Nothing in this period in:': 'V tomto období nic ve skupinách:',
  'Search the conversations': 'Hledání v konverzacích', 'Back to the groups': 'Zpět na skupiny', 'official': 'oficiální',
  'Every post and comment that matches, newest first.': 'Všechny odpovídající příspěvky a komentáře, nejnovější nahoře.',
  'Threat: report it and consider blocking': 'Výhrůžka: nahlaste ji a zvažte zablokování',
  'Report the comment to Facebook and, if it is serious, to the police. Blocking the account on your own page or asking the group administrator to remove it are the other options.': 'Nahlaste komentář Facebooku a v závažném případě policii. Další možností je účet zablokovat na vlastní stránce nebo požádat správce skupiny o jeho odstranění.',
  'Consider blocking or reporting this account': 'Zvažte zablokování nebo nahlášení tohoto účtu',
  'On your own page you can block the account. In a group you do not run, ask its administrator. Confirm the flags first, so the decision rests on what a person has checked.': 'Na vlastní stránce můžete účet zablokovat. Ve skupině, kterou nespravujete, požádejte jejího správce. Nejprve potvrďte označení, aby rozhodnutí stálo na tom, co ověřil člověk.',
  'Keep an eye on this account': 'Sledujte tento účet', 'One or two flags so far. Nothing to do yet beyond reviewing them.': 'Zatím jedno či dvě označení. Stačí je posoudit.',
  'A suggestion only. The system never blocks, reports or contacts anyone.': 'Jde jen o návrh. Systém nikdy nikoho neblokuje, nenahlašuje ani nekontaktuje.',
  'The analysis has no suggestion for this account.': 'Rozbor pro tento účet nemá žádný návrh.',
  'What the analysis suggests': 'Co navrhuje rozbor', 'How this account behaves here': 'Jak se tento účet zde chová',
  "Built only from what the account wrote in your watched groups and pages. The person's own profile is not read or stored.": 'Sestaveno jen z toho, co účet napsal ve sledovaných skupinách a na stránkách. Vlastní profil osoby se nečte ani neukládá.',
  "Open this person's profile on Facebook": 'Otevřít profil této osoby na Facebooku', 'Suggested by the analysis': 'Navrženo rozborem',
  'Accounts with a threat, or with repeated abuse or unsupported claims. These are pointers for a person; open the account to see what it wrote.': 'Účty s výhrůžkou nebo s opakovanými urážkami či nepodloženými tvrzeními. Jsou to vodítka pro člověka; otevřete účet a uvidíte, co napsal.',
  'See what this account wrote': 'Zobrazit, co tento účet napsal', 'Profile on Facebook': 'Profil na Facebooku',
  'Most to spend per month (US dollars)': 'Nejvyšší útrata za měsíc (americké dolary)',
  'Older posts to look at again for new comments (0 to 25)': 'Starší příspěvky, u kterých se znovu hledají nové komentáře (0 až 25)',
  'Only what is new is paid for. After the first fetch, each fetch asks for the few most recently active posts: new posts, and older posts that got a comment. Comments are fetched only where a post has more than last time, and only that many.': 'Platí se jen za to, co je nové. Po prvním načtení se každé další ptá na několik naposledy aktivních příspěvků: nové příspěvky a starší, ke kterým přibyl komentář. Komentáře se načítají jen tam, kde jich má příspěvek víc než minule, a jen tolik, kolik přibylo.',
  'What the picture shows:': 'Co je na obrázku:', 'No words in the picture.': 'Na obrázku nejsou žádná slova.',
  'the picture looks like a threat': 'obrázek vypadá jako výhrůžka', 'the picture looks abusive': 'obrázek vypadá urážlivě',
  'Undo this decision': 'Vrátit toto rozhodnutí', '↶ Undo': '↶ Vrátit zpět',
  'Decision undone. It is waiting for review again': 'Rozhodnutí vráceno. Položka znovu čeká na posouzení',
  'a problem': 'problém', 'fine': 'v pořádku', 'for a lawyer': 'pro právníka',
  'This flag is already waiting for review': 'Toto označení už čeká na posouzení',
  'People in the conversation': 'Lidé v diskusi',
  'Numbers about everyone who writes in your watched groups and pages, and below them only the accounts with a flagged post or comment. People who simply take part are counted, not listed.': 'Čísla o všech, kdo píší ve sledovaných skupinách a na stránkách, a pod nimi jen účty s označeným příspěvkem nebo komentářem. Lidé, kteří se jen účastní diskuse, jsou spočítáni, ne vypsáni.',
  'people wrote something': 'lidí něco napsalo', 'appeared for the first time': 'se objevilo poprvé', 'wrote today': 'psalo dnes',
  'likes and other reactions': 'lajků a jiných reakcí', 'comments on Facebook': 'komentářů na Facebooku', 'shares': 'sdílení',
  'people with something flagged': 'lidí s něčím označeným', 'By group': 'Podle skupin', 'Group or page': 'Skupina nebo stránka',
  'People writing': 'Píšících lidí', 'Posts': 'Příspěvky', 'Comments on Facebook': 'Komentáře na Facebooku', 'Reactions': 'Reakce', 'Shares': 'Sdílení', 'Most active post': 'Nejživější příspěvek',
  'How many people saw a post, and how many members or followers a group has, are not shown: Facebook does not give those numbers out for groups, so nothing that was fetched contains them. Reactions, comments and shares are the nearest measure of how far a post travelled.': 'Kolik lidí příspěvek vidělo a kolik má skupina členů nebo sledujících, se nezobrazuje: Facebook tato čísla u skupin neposkytuje, takže v načtených datech nejsou. Reakce, komentáře a sdílení jsou nejbližším měřítkem toho, jak daleko se příspěvek dostal.',
  'Accounts with something flagged': 'Účty s něčím označeným',
  'Only accounts with at least one flagged post or comment appear here. The counts point reviewers to where to look. They carry no consequence until flags are confirmed.': 'Zde jsou jen účty s alespoň jedním označeným příspěvkem nebo komentářem. Počty ukazují, kam se podívat. Nemají žádný důsledek, dokud označení nepotvrdí člověk.',
  'No account has a flagged post or comment.': 'Žádný účet nemá označený příspěvek ani komentář.',
  'The Facebook pages and groups being followed.': 'Sledované stránky a skupiny na Facebooku.', 'No page is connected.': 'Není připojena žádná stránka.',
  'Only the mayor can remove a source together with what was fetched from it': 'Zdroj i s tím, co z něj bylo načteno, může odstranit jen starosta',
  'Trends and elections': 'Vývoj a volby', 'Claims that are spreading': 'Šířící se tvrzení', 'Help for you': 'Pomoc pro vás', 'Evidence files': 'Záznamy pro policii',
  'Evidence file for police or a lawyer': 'Záznam pro policii nebo právníka', 'Evidence file created. Print it or save it as PDF': 'Záznam je vytvořen. Vytiskněte ho nebo uložte jako PDF',
  'Download again': 'Stáhnout znovu', 'No evidence file has been created yet.': 'Zatím nebyl vytvořen žádný záznam.', 'File': 'Soubor', 'Created': 'Vytvořeno', 'Items in it': 'Položek', 'Checksum': 'Kontrolní součet',
  'A file for the police or a lawyer about one flagged post or comment: what was written, by whom, where and when, the saved picture, the thread around it, and other flagged items by the same account. Create one with the button on any flagged item.': 'Soubor pro policii nebo právníka k jednomu označenému příspěvku či komentáři: co bylo napsáno, kým, kde a kdy, uložený obrázek, okolní diskuse a další označené položky téhož účtu. Vytvoříte ho tlačítkem u kterékoli označené položky.',
  'The file is downloaded to your computer. Open it and print it, or save it as PDF.': 'Soubor se stáhne do vašeho počítače. Otevřete ho a vytiskněte, nebo uložte jako PDF.',
  'It carries a checksum, and a copy stays on the server, so a later copy can be compared with the original.': 'Obsahuje kontrolní součet a kopie zůstává na serveru, takže pozdější kopii lze porovnat s originálem.',
  'It contains names and other personal data. Give it only to the police or your lawyer. Do not publish it.': 'Obsahuje jména a další osobní údaje. Předejte ho jen policii nebo svému právníkovi. Nezveřejňujte ho.',
  'Factual claims that keep coming back, with how fast they travel. Where a public document says otherwise, there is a short notice ready for you to change and publish yourself. The system publishes nothing.': 'Věcná tvrzení, která se stále vracejí, a jak rychle se šíří. Tam, kde veřejný dokument říká něco jiného, je připraveno krátké sdělení, které můžete upravit a sami zveřejnit. Systém nic nezveřejňuje.',
  'Before you publish, especially before an election': 'Než zveřejníte, zvlášť před volbami',
  'State the fact and where it can be checked. Nothing else.': 'Uveďte fakt a kde ho lze ověřit. Nic dalšího.',
  "Name no person, no candidate and no party, and do not comment on anyone's motives.": 'Nejmenujte žádnou osobu, kandidáta ani stranu a nekomentujte ničí pohnutky.',
  "Publish it where the municipality always publishes: the website and the official page, not as a reply in someone else's group.": 'Zveřejněte to tam, kde obec zveřejňuje vždy: na webu a na oficiální stránce, ne jako odpověď v cizí skupině.',
  'Add the link to the document. If the document is not public yet, publish it first.': 'Přidejte odkaz na dokument. Pokud dokument ještě není veřejný, nejprve ho zveřejněte.',
  'contradicts municipal records': 'v rozporu se záznamy obce', 'no document covers this': 'žádný dokument se tomu nevěnuje', 'active today': 'dnes aktivní',
  'Notice you can publish': 'Sdělení, které můžete zveřejnit', 'Copy the text': 'Zkopírovat text', 'Copied': 'Zkopírováno', 'Select the text and copy it by hand': 'Označte text a zkopírujte ho ručně',
  'The document behind this is private, so the notice does not quote it. Consider publishing the document.': 'Dokument, o který se to opírá, je neveřejný, proto ho sdělení necituje. Zvažte jeho zveřejnění.',
  'No document in your knowledge base covers this, so nothing can be quoted. If the municipality holds the facts, add the document under Documents and websites, and the next analysis will compare the claim with it.': 'Žádný z vašich dokumentů se tomu nevěnuje, takže není co citovat. Pokud obec fakta má, přidejte dokument v části Dokumenty a weby a příští rozbor s ním tvrzení porovná.',
  'No factual claim is being repeated right now.': 'Žádné věcné tvrzení se právě neopakuje.',
  'Being attacked for doing a public job wears people down, and it reaches families too. You do not have to carry it alone.': 'Útoky kvůli veřejné funkci člověka vyčerpávají a dopadají i na rodinu. Nemusíte na to být sami.',
  'In danger right now': 'Hrozí-li nebezpečí právě teď', 'Someone to talk to': 'S kým si promluvit', 'Legal help': 'Právní pomoc',
  'Emergency line': 'Tísňová linka', 'Police of the Czech Republic': 'Policie České republiky',
  'Linka první psychické pomoci: crisis line for adults, free, day and night': 'Linka první psychické pomoci: krizová linka pro dospělé, zdarma, nepřetržitě',
  'Bílý kruh bezpečí: help line for victims of crime, free, day and night': 'Bílý kruh bezpečí: linka pomoci obětem kriminality, zdarma, nepřetržitě',
  'Svaz měst a obcí ČR: advice for member municipalities': 'Svaz měst a obcí ČR: poradenství pro členské obce',
  'Bílý kruh bezpečí: free legal and psychological advice for victims of crime, in person in regional offices': 'Bílý kruh bezpečí: bezplatné právní a psychologické poradenství obětem trestných činů, osobně v krajských poradnách',
  'When you get a threat': 'Když dostanete výhrůžku', 'Do not answer it and do not delete it.': 'Neodpovídejte na ni a nemažte ji.',
  'Open the flagged item here and press Evidence file for police or a lawyer. It saves the text, the picture, the time and the link.': 'Otevřete zde označenou položku a stiskněte Záznam pro policii nebo právníka. Uloží text, obrázek, čas a odkaz.',
  'Report it to the police (158). Take the printed file with you.': 'Oznamte to policii (158). Vytištěný záznam vezměte s sebou.',
  'Report the comment to Facebook from the menu next to it, and ask the group administrator to remove it.': 'Nahlaste komentář Facebooku z nabídky vedle něj a požádejte správce skupiny o jeho odstranění.',
  'Tell your family and your deputy, so that you are not the only one who knows.': 'Řekněte to rodině a místostarostovi, ať o tom nevíte jen vy.',
  'If it keeps you awake or stays on your mind, call 116 123. That is what the line is for.': 'Pokud kvůli tomu nespíte nebo na to stále myslíte, zavolejte na 116 123. Od toho ta linka je.',
  'For your family and your staff': 'Pro vaši rodinu a zaměstnance',
  'Insults and threats are often read by partners, children and clerks before you see them. The lines above are for them as well. If a relative is named in a comment, add them under People we look out for, so that such comments are shown first.': 'Urážky a výhrůžky často čtou partneři, děti a úřednice dřív než vy. Linky výše jsou i pro ně. Je-li v komentáři jmenován někdo z rodiny, přidejte ho v části Koho chráníme, aby se takové komentáře zobrazovaly první.',
  'Check that these numbers are still current before you print this page for others.': 'Než stránku vytisknete pro ostatní, ověřte, že čísla stále platí.',
  'A threat is hard to read. See who can help you and what to do next.': 'Číst výhrůžku je těžké. Podívejte se, kdo vám může pomoci a co dělat dál.',
  'How busy the watched groups are week by week, set against elections and council meetings. Counts only: nothing here says how anyone votes or which side a person or a group is on.': 'Jak rušné jsou sledované skupiny týden po týdnu, ve vztahu k volbám a zasedáním zastupitelstva. Jen počty: nic zde neříká, jak kdo volí ani na čí straně je osoba či skupina.',
  'Posts and comments per week': 'Příspěvky a komentáře za týden', 'What to expect': 'Co čekat', 'Week by week': 'Týden po týdnu', 'Week of': 'Týden od',
  'New people': 'Noví lidé', 'Hostile share': 'Podíl nepřátelských', 'Flagged': 'Označeno', 'No data in this period.': 'V tomto období nejsou data.',
  'There is not enough stored history around a past election yet to say how much busier an election period is. It builds up as the groups are fetched.': 'Zatím není uloženo dost historie kolem minulých voleb, aby šlo říct, o kolik je předvolební období rušnější. Přibývá s každým načtením skupin.',
  'Hostile share: of the analysed items that week, how many were personal insults, dehumanising language or threats. Criticism, however sharp, is not counted.': 'Podíl nepřátelských: kolik z rozebraných položek toho týdne byly osobní urážky, ponižující výrazy nebo výhrůžky. Kritika, jakkoli ostrá, se nepočítá.',
  'Elections and council meetings': 'Volby a zasedání zastupitelstva', 'Date': 'Datum', 'What': 'Co', 'Per week in the 4 weeks before': 'Za týden ve 4 týdnech před',
  'Per week in the 2 weeks after': 'Za týden ve 2 týdnech po', 'Against a normal week': 'Proti běžnému týdnu', 'Election': 'Volby', 'Council meeting': 'Zasedání zastupitelstva', 'Other date': 'Jiné datum',
  'A dash means no posts are stored for those weeks. National election dates come from the Ministry of the Interior; add later ones when they are announced.': 'Pomlčka znamená, že za ty týdny nejsou uloženy žádné příspěvky. Celostátní termíny voleb jsou z Ministerstva vnitra; další přidejte, až budou vyhlášeny.',
  'Add to the calendar': 'Přidat do kalendáře', 'Added to the calendar': 'Přidáno do kalendáře', 'Subjects on the rise': 'Témata na vzestupu', 'The last two weeks against the two before.': 'Poslední dva týdny proti dvěma předchozím.',
  'No subjects yet.': 'Zatím žádná témata.', 'Early warning': 'Včasné varování', 'Open Unusual activity': 'Otevřít Neobvyklou aktivitu',
  'No open warning: no surge, no cluster of new accounts, no copied text.': 'Žádné otevřené varování: žádný nárůst, žádný shluk nových účtů, žádný zkopírovaný text.',
  'See the claims that are spreading': 'Zobrazit šířící se tvrzení', 'Only an event your municipality added can be removed': 'Odstranit lze jen událost, kterou přidala vaše obec',
  'sample only': 'jen vzorek',
  'Comments': 'Komentáře',
  'Email': 'E-mail', 'Password': 'Heslo', 'Sign in': 'Přihlásit se', 'Sign out': 'Odhlásit se', 'Loading…': 'Načítám…',
  'Language': 'Jazyk', 'Menu': 'Nabídka', 'Close menu': 'Zavřít nabídku',
  'Home': 'Domů', 'Needs your attention': 'Čeká na vás', 'Conversations': 'Diskuse', 'Summary': 'Souhrn',
  'Unusual activity': 'Neobvyklá aktivita', 'Account reviews': 'Posouzení účtů', 'Settings and more': 'Nastavení a další',
  'All flagged items': 'Všechny označené položky', 'Accounts': 'Účty', 'Watch list': 'Sledované zdroje',
  'Documents': 'Dokumenty obce', 'Managers': 'Spolupracovníci', 'Audit log': 'Záznam činností', 'My account': 'Můj účet',
  'Assistants': 'Asistenti', 'What we monitor': 'Co sledujeme', 'Documents and websites': 'Dokumenty a weby',
  'Platform administration. Mayors and assistants sign in on a different page.': 'Správa platformy. Starostové a asistenti se přihlašují na jiné stránce.',
  'Sign-in for mayors and assistants': 'Přihlášení pro starosty a asistenty', 'Sign-in for the platform admin': 'Přihlášení pro správce platformy',
  'This sign-in page is for the platform admin. Mayors and assistants sign in at /app/': 'Tato stránka je pro správce platformy. Starostové a asistenti se přihlašují na adrese /app/',
  'The platform admin signs in at /admin/': 'Správce platformy se přihlašuje na adrese /admin/',
  'Wrong email or password': 'Nesprávný e-mail nebo heslo',
  'Change name, email or password': 'Změnit jméno, e-mail nebo heslo', 'New password (leave empty to keep)': 'Nové heslo (prázdné = beze změny)',
  'Save changes': 'Uložit změny', 'Changes saved': 'Změny uloženy', 'Activate again': 'Znovu aktivovat', 'Delete': 'Smazat',
  'Account activated again': 'Účet znovu aktivován', 'Account deleted': 'Účet smazán', 'No assistants yet.': 'Zatím žádní asistenti.',
  'Add an assistant': 'Přidat asistenta', 'Assistant account created': 'Účet asistenta vytvořen',
  'New assistants see pseudonyms instead of author names until you allow names.': 'Noví asistenti vidí místo jmen autorů pseudonymy, dokud jména nepovolíte.',
  'Delete this account for good? This is possible only because it was never used.': 'Smazat tento účet natrvalo? Jde to jen proto, že nebyl nikdy použit.',
  'Another account already uses this email': 'Tento e-mail už používá jiný účet',
  'This account has already been used, so it can only be deactivated. Its actions stay in the audit log': 'Tento účet už byl použit, proto ho lze jen deaktivovat. Jeho činnosti zůstávají v záznamu.',
  'Red: threat to life, or aimed at family': 'Červená: ohrožení života nebo míří na rodinu',
  'Orange: indirect threat or serious abuse': 'Oranžová: nepřímá výhrůžka nebo hrubá urážka',
  'Yellow: threat to property': 'Žlutá: výhrůžka poškozením majetku', 'Blue: claim to check': 'Modrá: tvrzení k ověření',
  'Any colour': 'Jakákoli barva', 'All colours': 'Všechny barvy', 'Waiting, by colour': 'Čeká, podle barvy',
  'People we look out for': 'Koho chráníme', 'The mayor': 'Starosta / starostka', 'Family member': 'Člen rodiny',
  'Colleague at the office': 'Kolega z úřadu', 'Someone else': 'Někdo jiný',
  'Name yourself, your family and anyone else who may be targeted. When a comment in a monitored page or group names one of them and is abusive or threatening, it is marked red and shown first.':
    'Uveďte sebe, svou rodinu a kohokoli dalšího, kdo může být terčem. Když je komentář na sledované stránce nebo ve skupině jmenuje a je urážlivý nebo výhrůžný, označí se červeně a zobrazí jako první.',
  'What this does and does not do.': 'Co to dělá a co ne.',
  "Only the names are stored. Nobody's Facebook profile is read, and nothing is collected about these people. A comment that names them politely is not flagged.":
    'Ukládají se jen jména. Ničí profil na Facebooku se nečte a o těchto lidech se nic nesbírá. Komentář, který je jmenuje slušně, se neoznačí.',
  'Change': 'Změnit', 'Who it is': 'Kdo to je', 'Other spellings or nicknames, separated by commas': 'Jiné zápisy jména nebo přezdívky, oddělené čárkou',
  'Nobody is on the list yet.': 'Na seznamu zatím nikdo není.', 'Add a person': 'Přidat osobu', 'Add to the list': 'Přidat na seznam',
  'Only the mayor can change this list.': 'Tento seznam může měnit jen starosta.', 'Remove this person from the list?': 'Odebrat tuto osobu ze seznamu?',
  'Removed from the list': 'Odebráno ze seznamu', 'Added to the list. It applies from the next analysis': 'Přidáno na seznam. Platí od příštího rozboru',
  '▲ names a protected person': '▲ jmenuje chráněnou osobu',
  'This text names someone on your list of people to look out for.': 'Tento text jmenuje někoho z vašeho seznamu chráněných osob.',
  'Only the mayor can change this': 'Toto může měnit jen starosta',
  "The municipality's own documents and web pages. Factual claims in comments are compared with these, and every verdict quotes the passage it rests on.":
    'Vlastní dokumenty a webové stránky obce. Faktická tvrzení z komentářů se s nimi porovnávají a každý závěr cituje pasáž, o kterou se opírá.',
  "Pages of the municipality's own website. Each is read again on its own and counts as a public document.": 'Stránky vlastního webu obce. Každá se sama znovu načítá a počítá se jako veřejný dokument.',
  'Last read': 'Naposledy načteno', 'Read again every': 'Znovu načíst každých', 'Read now': 'Načíst teď',
  'No website has been added yet.': 'Zatím nebyl přidán žádný web.', 'Add an official web page': 'Přidat oficiální webovou stránku',
  'Read again every (hours)': 'Znovu načíst každých (hodin)', 'Add and read now': 'Přidat a načíst', 'new': 'nový',
  'Page read': 'Stránka načtena', 'The page could not be read': 'Stránku se nepodařilo načíst', 'Page added and read': 'Stránka přidána a načtena',
  'Added, but the page could not be read yet': 'Přidáno, ale stránku se zatím nepodařilo načíst',
  'Remove this web page? Its text leaves the documents too.': 'Odebrat tuto webovou stránku? Její text zmizí i z dokumentů.',
  'This address is already on the list': 'Tato adresa už na seznamu je',
  'Addresses on private or local networks cannot be added': 'Adresy v soukromé nebo místní síti nelze přidat',
  'Draft a reply': 'Navrhnout odpověď', 'A reply you can post yourself': 'Odpověď, kterou můžete sami zveřejnit',
  'The proof is in a private document, so the draft does not quote it.': 'Důkaz je v neveřejném dokumentu, proto ho návrh necituje.',
  'Nothing is posted for you. Change the wording as you like, copy it, and post it on Facebook yourself.': 'Nic se za vás nezveřejňuje. Text si upravte, zkopírujte a na Facebook ho vložte sami.',
  'Copy the text': 'Zkopírovat text', 'Copied': 'Zkopírováno',
  'A reply is drafted only for a claim that contradicts a document.': 'Odpověď se navrhuje jen k tvrzení, které je v rozporu s dokumentem.',
  'Facebook pages your municipality runs': 'Facebookové stránky, které obec spravuje',
  'Connect each page with its own access key from Meta. Posts and comments are fetched only for pages whose key passed its test. Meta gives no such access to groups or personal profiles.':
    'Každou stránku připojte jejím vlastním přístupovým klíčem od společnosti Meta. Příspěvky a komentáře se načítají jen u stránek, jejichž klíč prošel testem. Ke skupinám a osobním profilům Meta takový přístup nedává.',
  'Keys cannot be saved yet: the server has no CIVSHIELD_SECRET_KEY setting. Ask the platform admin to set it.': 'Klíče zatím nelze uložit: server nemá nastaveno CIVSHIELD_SECRET_KEY. Požádejte správce platformy.',
  '✓ connected': '✓ připojeno', '✕ key refused': '✕ klíč odmítnut', 'not tested': 'neověřeno',
  'Test the key': 'Ověřit klíč', 'Disconnect': 'Odpojit', 'Replace the key': 'Vyměnit klíč', 'New access key': 'Nový přístupový klíč',
  'Save and test': 'Uložit a ověřit', 'No page is connected. The demo runs on synthetic sources.': 'Není připojena žádná stránka. Ukázka běží na smyšlených zdrojích.',
  'Connect a page': 'Připojit stránku', 'Page id': 'ID stránky', 'Name (optional)': 'Název (nepovinný)', 'Page access key': 'Přístupový klíč stránky',
  'The key is stored encrypted, is never shown again, and belongs to this municipality only.': 'Klíč se ukládá šifrovaně, už se nikdy nezobrazí a patří jen této obci.',
  'Connect and test': 'Připojit a ověřit', 'Groups and other pages': 'Skupiny a další stránky',
  'The key works': 'Klíč funguje', 'Facebook refused the key': 'Facebook klíč odmítl', 'Page connected': 'Stránka připojena',
  'Saved, but Facebook refused the key': 'Uloženo, ale Facebook klíč odmítl',
  'Disconnect this page? The key is forgotten and the page is paused.': 'Odpojit tuto stránku? Klíč se zapomene a stránka se pozastaví.',
  'This page is already connected': 'Tato stránka už je připojena',
  'Words in the picture:': 'Slova v obrázku:', 'Open on the demo page': 'Otevřít na ukázkové stránce',
  'The picture could not be read. A person has to look at it.': 'Obrázek se nepodařilo přečíst. Musí se na něj podívat člověk.',
  'Not signed in, or the session has expired': 'Nejste přihlášeni nebo přihlášení vypršelo',
  'Only the mayor or a manager of the municipality can review flags': 'Označení může posuzovat jen starosta nebo asistent obce',
  'This municipality is suspended': 'Tato obec je pozastavena', 'Municipality not found': 'Obec nenalezena', 'Not found': 'Nenalezeno',
  'This conflicts with existing data': 'Koliduje s existujícími daty', 'This source is already on the watch list': 'Tento zdroj už je mezi sledovanými',
  'Groups, other pages and profiles, read through Apify': 'Skupiny, cizí stránky a profily načítané přes Apify',
  "For what Meta's own connection does not reach. Apify charges for every post and comment it returns, so each source has small limits and nothing is fetched until you press Fetch now or set a schedule.":
    'Pro to, kam vlastní připojení společnosti Meta nedosáhne. Apify účtuje každý vrácený příspěvek a komentář, proto má každý zdroj malé limity a nic se nenačte, dokud nestisknete Načíst teď nebo nenastavíte plán.',
  '1. Your Apify token': '1. Váš token Apify', '✓ token works': '✓ token funguje', '✕ token refused': '✕ token odmítnut', 'No token saved yet.': 'Zatím není uložen žádný token.',
  'Replace the token': 'Vyměnit token', 'Apify API token': 'Token Apify API', 'Most paid results per month': 'Nejvýše placených výsledků za měsíc',
  'The token is stored encrypted and never shown again. Saving it runs one free check; it does not fetch anything.': 'Token se ukládá šifrovaně a už se nikdy nezobrazí. Uložení spustí jednu bezplatnou kontrolu; nic se nenačítá.',
  'Save and check': 'Uložit a ověřit', 'Forget the token': 'Zapomenout token', "2. Meta's permission": '2. Souhlas společnosti Meta',
  "I confirm that the municipality has Meta's permission to collect this content through a scraping service.": 'Potvrzuji, že obec má souhlas společnosti Meta sbírat tento obsah pomocí služby pro stahování dat.',
  'Nothing is fetched until this is ticked. Your confirmation is recorded with your name and the time.': 'Dokud to není zaškrtnuto, nic se nenačítá. Potvrzení se zaznamená s vaším jménem a časem.',
  '3. Add a group, page or profile': '3. Přidat skupinu, stránku nebo profil', 'What it is': 'Co to je', 'Public group': 'Veřejná skupina',
  'Page of someone else': 'Cizí stránka', 'Profile of a protected person': 'Profil chráněné osoby', 'Facebook address': 'Adresa na Facebooku',
  'Posts per fetch (1 to 25)': 'Příspěvků na jedno načtení (1 až 25)', 'Comments per fetch (0 to 200)': 'Komentářů na jedno načtení (0 až 200)',
  'Fetch by itself every (hours, empty = never)': 'Načítat samo každých (hodin, prázdné = nikdy)', 'Whose profile it is': 'Čí je to profil',
  'This person agreed to their profile being watched for threats and abuse.': 'Tato osoba souhlasila se sledováním svého profilu kvůli výhrůžkám a urážkám.',
  'Only their public posts and the comments under them are read.': 'Čtou se jen její veřejné příspěvky a komentáře pod nimi.',
  'Adding does not fetch anything.': 'Přidáním se nic nenačte.', 'Fetch now': 'Načíst teď', 'Fetching… this can take a few minutes': 'Načítám… může to trvat několik minut',
  'The fetch failed': 'Načtení se nezdařilo', 'Forget the Apify token? Fetching through Apify stops.': 'Zapomenout token Apify? Načítání přes Apify se zastaví.',
  'Confirmation recorded': 'Potvrzení zaznamenáno', 'Confirmation withdrawn. Fetching is stopped': 'Potvrzení odvoláno. Načítání je zastaveno',
  'The token works': 'Token funguje', 'Apify refused the token': 'Apify token odmítlo', 'Added. Press Fetch now when you want to read it': 'Přidáno. Až budete chtít číst, stiskněte Načíst teď',
  'Pressure on protected people': 'Tlak na chráněné osoby',
  'Comments on their own profiles, where those are watched, and comments elsewhere that name them.': 'Komentáře na jejich vlastních profilech, pokud se sledují, a komentáře jinde, které je jmenují.',
  'Person': 'Osoba', 'Comments on own profile': 'Komentáře na vlastním profilu', 'Named elsewhere': 'Jmenováni jinde', 'Abusive or threatening': 'Urážlivé nebo výhrůžné',
  'Threats': 'Výhrůžky', 'From accounts': 'Od účtů', 'profile not watched': 'profil se nesleduje', 'profile': 'profil',
  'Municipalities': 'Obce', 'All users': 'Všichni uživatelé', 'Working in': 'Pracuji v obci',
  'Choose a municipality…': 'Vyberte obec…', 'Sections': 'Části aplikace',
  'admin': 'správce platformy', 'mayor': 'starosta / starostka', 'manager': 'asistent',
  'Your session has ended. Please sign in again.': 'Přihlášení vypršelo. Přihlaste se prosím znovu.',
  'Choose a municipality first': 'Nejprve vyberte obec',

  // ---- names of things
  'Offensive': 'Urážlivé', 'Threat': 'Výhrůžka', 'Contradicts municipal records': 'V rozporu s dokumenty obce',
  'No source in knowledge base': 'Bez zdroje v dokumentech obce', 'Impersonation': 'Vydávání se za obec',
  'Factual criticism': 'Věcná kritika', 'Strong opinion or sarcasm': 'Ostrý názor nebo sarkasmus',
  'Personal insult or vulgar abuse': 'Osobní urážka nebo vulgární nadávka',
  'Dehumanising language or unsupported accusation': 'Ponižující výrazy nebo nepodložené obvinění',
  'Dehumanising language or unsupported accusation of a crime': 'Ponižující výrazy nebo nepodložené obvinění z trestného činu',
  'Threat or approval of violence': 'Výhrůžka nebo schvalování násilí',
  'Threat, or approval of violence or vandalism': 'Výhrůžka nebo schvalování násilí či vandalismu',
  '✓ Matches municipal records': '✓ Odpovídá dokumentům obce', '≠ Contradicts municipal records': '≠ V rozporu s dokumenty obce',
  '? No source in knowledge base': '? Bez zdroje v dokumentech obce', '– Not checkable': '– Nelze ověřit',
  'No action': 'Bez opatření', 'Warn the account': 'Upozornit účet', 'Report to Facebook': 'Nahlásit Facebooku',
  'Ask the group admin': 'Požádat správce skupiny', 'Remove from our own page or group': 'Odstranit z naší stránky nebo skupiny',
  'Refer for legal assessment': 'Předat k právnímu posouzení',
  'Surge of activity': 'Náhlý nárůst aktivity', 'Identical text from several accounts': 'Stejný text z několika účtů',
  'Cluster of newly seen accounts': 'Skupina nově viděných účtů', 'Page with a lookalike name': 'Stránka s podobným názvem',
  'Supportive': 'Podporující', 'Critical, without abuse': 'Kritické, bez urážek', 'Critical': 'Kritické', 'Hostile': 'Nepřátelské',
  'Mixed': 'Smíšené', 'No clear position': 'Bez jasného postoje',
  'backs the comment above': 'souhlasí s komentářem výše', 'pushes back on the comment above': 'nesouhlasí s komentářem výše',
  'See author names': 'Vidět jména autorů', 'Manage watch list': 'Spravovat sledované zdroje',
  'Manage knowledge base': 'Spravovat dokumenty obce', 'Decide account reviews': 'Rozhodovat o posouzení účtů',
  'Export evidence': 'Exportovat podklady',
  // statuses and small words
  'open': 'otevřené', 'confirmed': 'potvrzené', 'escalated': 'předané právníkovi', 'dismissed': 'zamítnuté', 'actioned': 'vyřízené',
  'expired': 'vypršelé', 'acknowledged': 'vzato na vědomí', 'active': 'aktivní', 'inactive': 'neaktivní', 'paused': 'pozastavené',
  'error': 'chyba', 'suspended': 'pozastavená', 'ready': 'připraveno', 'ok': 'v pořádku', 'partial': 'částečně',
  'post': 'příspěvek', 'comment': 'komentář', 'page': 'stránka', 'group': 'skupina', 'yes': 'ano', 'no': 'ne',
  'Post': 'Příspěvek', 'Comment': 'Komentář', 'Page': 'Stránka', 'Group': 'Skupina',
  'Hiding real names': 'Skrývání skutečných jmen', '✓ on': '✓ zapnuto', '▲ off': '▲ vypnuto',
  'Everyone sees made-up stand-in names. Real names stay hidden.': 'Všichni vidí vymyšlená zástupná jména. Skutečná jména zůstávají skrytá.',
  'Real names are shown. Switch hiding back on as soon as you can.': 'Skutečná jména jsou zobrazena. Skrývání znovu zapněte, jakmile to půjde.',
  'Switch hiding off': 'Vypnout skrývání', 'Hide real names again': 'Znovu skrýt skutečná jména', 'Only the mayor can change this.': 'Změnit to může jen starosta.',
  'Warning: switching this off shows the real names of everyone who wrote in the watched groups, on every page, until you switch it back on. Do this only if you must. It is written to the audit log.': 'Upozornění: vypnutím se na všech stránkách zobrazí skutečná jména všech, kdo psali ve sledovaných skupinách, dokud skrývání znovu nezapnete. Udělejte to jen v nutném případě. Zapíše se to do protokolu.',
  'Why do you need the real names? (at least 10 characters)': 'Proč skutečná jména potřebujete? (alespoň 10 znaků)',
  'No reason given, the names stay hidden.': 'Důvod nebyl uveden, jména zůstávají skrytá.',
  'Real names are hidden again.': 'Skutečná jména jsou opět skrytá.', 'Real names are now shown.': 'Skutečná jména jsou nyní zobrazena.',
  'Delete': 'Smazat', 'Evidence file deleted.': 'Záznam byl smazán.',
  'Delete this evidence file from the server? This cannot be undone. The audit log keeps a note that it existed.': 'Smazat tento záznam ze serveru? Nelze to vrátit. V protokolu zůstane poznámka, že existoval.',
  'stand-in name': 'zástupné jméno',
  'Real names are hidden. This is a made-up stand-in name. Only the mayor can show the real one, with a reason.': 'Skutečná jména jsou skryta. Toto je vymyšlené zástupné jméno. Skutečné může zobrazit jen starosta a musí uvést důvod.',
  'You asked to see this real name. It is hidden again afterwards.': 'Požádali jste o zobrazení skutečného jména. Poté se opět skryje.',
  'Picture hidden while names are hidden. It may show names or faces. Show it': 'Obrázek je skrytý, dokud jsou skryta jména. Mohou na něm být jména nebo tváře. Zobrazit',
  'Real names are hidden for everyone. What you see is a made-up stand-in name.': 'Skutečná jména jsou skryta pro všechny. Vidíte vymyšlené zástupné jméno.',
  'Show the real name': 'Zobrazit skutečné jméno',
  'Only the mayor can show a real name.': 'Skutečné jméno může zobrazit jen starosta.',
  "Warning: you are about to see a real person's name. Do this only when you need it, for example to report a threat to the police. Your name, the time and your reason are written to the audit log.": 'Upozornění: chystáte se zobrazit skutečné jméno člověka. Udělejte to jen tehdy, když je to nutné, například kvůli oznámení výhrůžky policii. Vaše jméno, čas a důvod se zapíší do protokolu.',
  'Why do you need the real name? (at least 10 characters)': 'Proč skutečné jméno potřebujete? (alespoň 10 znaků)',
  'No reason given, the name stays hidden.': 'Důvod nebyl uveden, jméno zůstává skryté.',
  'The real name is shown to you for 15 minutes.': 'Skutečné jméno se vám zobrazí na 15 minut.',
  'Only the mayor can show a real name': 'Skutečné jméno může zobrazit jen starosta',
  'pseudonym': 'pseudonym', '✓ official': '✓ oficiální', 'private': 'neveřejný', 'public': 'veřejný',
  'none': 'nikoho', 'family': 'rodinu', 'official': 'úředníka', 'municipality': 'obec', 'other user': 'jiného uživatele',
  'budget': 'rozpočet', 'resolution': 'usnesení', 'notice': 'oznámení', 'contract': 'smlouva', 'website': 'web', 'other': 'jiné',
  'synthetic feed': 'ukázková data', 'Facebook Page API': 'rozhraní Facebooku pro stránky', 'staff, by hand': 'zaměstnanci, ručně',
  'Your account shows pseudonyms. The mayor can allow names.': 'Váš účet zobrazuje pseudonymy. Jména může povolit starosta.',
  'waiting for analysis': 'čeká na rozbor', 'needs a human look': 'musí přečíst člověk',
  'not analysed: not Czech': 'nerozebráno: není česky',
  'This text is not in Czech. The analysis reads Czech only, so a person has to read it.':
    'Tento text není česky. Rozbor čte jen češtinu, proto ho musí přečíst člověk.',
  'Open thread': 'Otevřít diskusi', 'Original on Facebook': 'Originál na Facebooku',
  'Show in English': 'Zobrazit anglicky', 'Hide English': 'Skrýt angličtinu',
  'English, written for the demo:': 'Anglicky, napsáno pro ukázku:',
  'No data yet': 'Zatím žádná data', 'Nothing here': 'Nic tu není',

  // ---- home
  "What needs a person's attention now. Nothing here has any consequence until someone confirms it.":
    'Co teď potřebuje pozornost člověka. Nic z toho nemá žádné důsledky, dokud to někdo nepotvrdí.',
  'Start reviewing': 'Začít procházet', 'Look at these first': 'Podívat se nejdřív na tyto', 'Read the conversations': 'Číst diskuse',
  'Nothing is waiting for you. Everything has been reviewed.': 'Nic na vás nečeká. Vše je posouzeno.',
  'No possible threats are waiting.': 'Žádné možné výhrůžky nečekají.',
  'Other things to look at': 'Další věci k nahlédnutí',
  'Open pattern alerts': 'Otevřená upozornění na neobvyklou aktivitu', 'Open account reviews': 'Otevřená posouzení účtů',
  'Waiting for the next analysis': 'Čeká na další rozbor',
  'Reading the comments': 'Čtení komentářů',
  'Run analysis now': 'Spustit rozbor teď', 'Analyzer': 'Analyzátor', 'Which analyzer reads the comments': 'Který analyzátor čte komentáře',
  'Re-read everything': 'Přečíst vše znovu',
  'Reads every item again with the chosen analyzer. Flags a person already reviewed are kept.':
    'Přečte každou položku znovu zvoleným analyzátorem. Označení, která už posoudil člověk, zůstanou.',
  'Fetch new posts': 'Načíst nové příspěvky', 'No analysis has run yet.': 'Rozbor zatím neproběhl.',
  'Show them': 'Zobrazit je', 'More numbers and charts': 'Další čísla a grafy',
  'Posts and comments per day': 'Příspěvky a komentáře za den', 'Last 14 days, all watched sources': 'Posledních 14 dní, všechny sledované zdroje',
  'Open flags by reason': 'Otevřená označení podle důvodu', 'Tone of everything analysed': 'Tón všeho, co bylo rozebráno',
  'Levels 0 and 1 are legitimate criticism and are never flagged': 'Stupně 0 a 1 jsou oprávněná kritika a nikdy se neoznačují',
  'Review so far': 'Dosavadní posouzení', 'Confirmed': 'Potvrzeno', 'Escalated': 'Předáno právníkovi', 'Dismissed': 'Zamítnuto',
  'False-alert rate': 'Podíl planých označení', 'nothing reviewed yet': 'zatím nic neposouzeno',
  'Items stored': 'Uložené položky', 'Sources': 'Zdroje',
  'Analysing…': 'Probíhá rozbor…', 'Analysing… this can take minutes': 'Probíhá rozbor… může to trvat několik minut',
  'Re-read every item with an AI analyzer? This can take several minutes and uses your AI quota.':
    'Přečíst každou položku znovu pomocí AI analyzátoru? Může to trvat několik minut a čerpá to váš limit AI.',

  // ---- review one at a time
  'One at a time': 'Jedna po druhé',
  'Read the comment and the reason, then choose. You can always change a decision later.':
    'Přečtěte si komentář a důvod, pak vyberte. Rozhodnutí můžete kdykoli později změnit.',
  'Why it was flagged:': 'Proč to bylo označeno:', 'Yes, this is a problem': 'Ano, je to problém', 'No, this is fine': 'Ne, je to v pořádku',
  'Skip for now': 'Zatím přeskočit', 'Read the whole conversation': 'Přečíst celou diskusi', 'Hand to a lawyer': 'Předat právníkovi',
  'All done': 'Hotovo', 'Nothing more is waiting for your review.': 'Na posouzení už nic nečeká.', 'Back to home': 'Zpět domů',
  'Show the skipped items again': 'Znovu ukázat přeskočené položky', 'All kinds': 'Všechny druhy', 'Threats only': 'Jen výhrůžky',
  'Abuse and threats': 'Urážky a výhrůžky', 'Claims to check': 'Tvrzení k ověření', 'See them all as a list': 'Zobrazit vše jako seznam',

  // ---- insights
  'Insights': 'Souhrn',
  'What the stored posts and comments add up to. Counts of attitude come from the analysis and are approximate; they describe what was written, not who a person is.':
    'Co dohromady říkají uložené příspěvky a komentáře. Počty podle postoje pocházejí z rozboru a jsou přibližné; popisují, co bylo napsáno, ne to, kdo člověk je.',
  'In short': 'Stručně', 'Accounts by attitude toward the municipality': 'Účty podle postoje k obci',
  'Posts and comments by attitude': 'Příspěvky a komentáře podle postoje',
  'Items aimed at the mayor, officials or their families, per day': 'Položky mířené na starostu, úředníky nebo jejich rodiny, za den',
  'Their tone': 'Jejich tón', 'Levels 0 and 1 are legitimate criticism': 'Stupně 0 a 1 jsou oprávněná kritika', 'By source': 'Podle zdroje',
  'Source': 'Zdroj', 'Items': 'Položky', 'No item is currently flagged.': 'Momentálně není označena žádná položka.',
  'Accounts to look at: confirmed by a person': 'Účty k nahlédnutí: potvrzeno člověkem',
  'What each account wrote, counted only from flags a reviewer confirmed.': 'Co který účet napsal, počítáno jen z označení, která potvrdil člověk.',
  'Nothing confirmed yet. Review the flag queue first.': 'Zatím nic nepotvrzeno. Nejprve projděte označené položky.',
  'Accounts to look at: raised by the analysis, not yet reviewed': 'Účty k nahlédnutí: označil rozbor, člověk zatím neposoudil',
  'Pointers for where to look next. These counts carry no consequence until a person confirms the flags behind them.':
    'Vodítka, kam se podívat. Tyto počty nemají žádné důsledky, dokud označení nepotvrdí člověk.',
  'No unreviewed flags.': 'Žádná neposouzená označení.',

  // ---- feed and thread
  'Live feed': 'Diskuse', '← Live feed': '← Diskuse', '← Conversations': '← Diskuse',
  'Every post and comment from the watched sources, newest first.': 'Každý příspěvek a komentář ze sledovaných zdrojů, nejnovější nahoře.',
  'Search the text': 'Hledat v textu', 'All sources': 'Všechny zdroje', 'Any tier': 'Jakákoli závažnost', 'Flag tier': 'Závažnost',
  'Red flags': 'Červená označení', 'Yellow flags': 'Žlutá označení', 'Flagged only': 'Jen označené', 'Apply': 'Použít',
  'Refresh every 5 s': 'Obnovovat každých 5 s', 'No posts or comments match.': 'Nic neodpovídá.', 'Show more': 'Zobrazit další',
  'The item, what the analysis found, and the thread it belongs to.': 'Položka, co v ní rozbor našel, a diskuse, do které patří.',
  'Analysis': 'Rozbor', 'Tone': 'Tón', 'Aimed at': 'Míří na', 'About the municipality': 'Týká se obce', 'Confidence': 'Jistota',
  'Flags on this item': 'Označení této položky', 'Factual claims checked': 'Ověřená faktická tvrzení',
  'The comment says': 'Komentář říká', 'Municipal records say': 'Dokumenty obce říkají',
  'No passage in the knowledge base addresses this.': 'V dokumentech obce o tom není žádná pasáž.',
  'Flag this item by hand': 'Označit tuto položku ručně', 'Reason type': 'Druh důvodu', 'Severity (1 to 4)': 'Závažnost (1 až 4)',
  'Why': 'Proč', 'Add flag': 'Přidat označení',
  'Replies sit under the comment they answer. A coloured box explains why an item was flagged; everything without a box was left alone.':
    'Odpovědi jsou pod komentářem, na který reagují. Barevný rámeček vysvětluje, proč byla položka označena; vše bez rámečku zůstalo bez zásahu.',
  'not analysed yet': 'zatím nerozebráno', 'a flag here was dismissed': 'označení zde bylo zamítnuto', 'details': 'podrobnosti',
  'Document': 'Dokument', 'added by a reviewer': 'přidal člověk',

  // ---- flags
  'Flags': 'Označené položky',
  'Most severe first. Confirm what is right, dismiss false alerts. Only confirmed flags count toward anything.':
    'Nejzávažnější nahoře. Potvrďte, co je správně, a zamítněte plané poplachy. Počítají se jen potvrzená označení.',
  'Open': 'Otevřené', 'All': 'Vše', 'Tier': 'Závažnost', 'Red and yellow': 'Červená i žlutá',
  'Red: abuse and threats': 'Červená: urážky a výhrůžky', 'Yellow: claims to check': 'Žlutá: tvrzení k ověření',
  'Reason': 'Důvod', 'Any reason': 'Jakýkoli důvod', 'No flags here.': 'Žádná označení.',
  'Note (optional)': 'Poznámka (nepovinná)', 'Note': 'Poznámka', 'Confirm': 'Potvrdit', 'False alert': 'Planý poplach',
  'Dismiss as false alert': 'Zamítnout jako planý poplach', 'Escalate for legal review': 'Předat k právnímu posouzení',
  'Open thread and evidence': 'Otevřít diskusi a podklady',
  'Flag confirmed': 'Označení potvrzeno', 'Dismissed as a false alert': 'Zamítnuto jako planý poplach',
  'Escalated for legal review': 'Předáno k právnímu posouzení', 'Flag added': 'Označení přidáno',

  // ---- account reviews
  'Why this review opened:': 'Proč se posouzení otevřelo:', 'Open the evidence': 'Otevřít podklady',
  'Everything from this account': 'Vše od tohoto účtu', '← Account reviews': '← Posouzení účtů', 'Account review': 'Posouzení účtu',
  'The system takes no action against any account. This page records what a person decided, and why.':
    'Systém sám proti žádnému účtu nic nepodniká. Tato stránka zaznamenává, co rozhodl člověk a proč.',
  'Decision': 'Rozhodnutí', 'What will be done': 'Co se udělá', 'Record decision': 'Zaznamenat rozhodnutí',
  'Your account cannot decide reviews. The mayor can.': 'Váš účet nemůže o posouzeních rozhodovat. Starosta ano.',
  'A review opens when one account has several flags that a person already confirmed, spread over several days. It is a prompt to look, not a verdict, and it expires after 90 days.':
    'Posouzení se otevře, když má jeden účet několik označení potvrzených člověkem v různých dnech. Je to výzva k nahlédnutí, ne rozsudek, a po 90 dnech vyprší.',
  'Actioned': 'Vyřízené', 'Expired': 'Vypršelé',
  'No account reviews. They open only after flags are confirmed.': 'Žádná posouzení účtů. Otevírají se až po potvrzení označení.',
  'Decision recorded': 'Rozhodnutí zaznamenáno',

  // ---- alerts
  'Pattern alerts': 'Neobvyklá aktivita',
  'Counts that stand out: surges, identical texts, new accounts appearing together, lookalike names. Each one states a measurement, never a conclusion about who is behind it.':
    'Počty, které vybočují: náhlé nárůsty, stejné texty, nové účty objevující se společně, podobné názvy. Každé upozornění uvádí měření, nikdy závěr o tom, kdo za ním stojí.',
  'Acknowledged': 'Vzato na vědomí', 'Acknowledge': 'Vzít na vědomí', 'Dismiss': 'Zamítnout', 'No alerts.': 'Žádná upozornění.',

  // ---- accounts
  '← Accounts': '← Účty',
  'What this account wrote in your watched sources. Only what Facebook shows publicly is stored.':
    'Co tento účet napsal ve vašich sledovaných zdrojích. Ukládá se jen to, co Facebook zobrazuje veřejně.',
  'First seen': 'Poprvé viděn', 'Last seen': 'Naposledy viděn', 'Profile': 'Profil', 'Open on Facebook': 'Otevřít na Facebooku',
  'Accounts that posted in your watched sources in the last 30 days. The counts point reviewers to where to look. They carry no consequence until flags are confirmed.':
    'Účty, které za posledních 30 dní psaly ve vašich sledovaných zdrojích. Počty ukazují, kam se podívat. Nemají žádné důsledky, dokud nejsou označení potvrzena.',
  'Account': 'Účet', 'Flagged by analysis': 'Označil rozbor', 'Confirmed by a person': 'Potvrdil člověk',
  'Days with confirmed flags': 'Dny s potvrzeným označením', 'Supportive / critical / hostile': 'Podporující / kritické / nepřátelské',
  'Items by attitude toward the municipality': 'Položky podle postoje k obci',

  // ---- watch list
  'The Facebook pages and groups being followed. Facebook offers no way to read groups automatically, so groups are filled by hand; the prototype also offers synthetic sources that fill themselves.':
    'Sledované stránky a skupiny na Facebooku. Facebook neumožňuje číst skupiny automaticky, proto se plní ručně; prototyp nabízí i ukázkové zdroje, které se plní samy.',
  'Kind': 'Druh', 'Filled by': 'Plní', 'Status': 'Stav', 'Last checked': 'Naposledy zkontrolováno', 'Resume': 'Obnovit', 'Pause': 'Pozastavit',
  'Remove': 'Odebrat', 'Nothing is being watched yet.': 'Zatím se nic nesleduje.',
  'Add a synthetic source': 'Přidat ukázkový zdroj', 'Invented pages and groups for the prototype.': 'Smyšlené stránky a skupiny pro prototyp.',
  'Add to watch list': 'Přidat mezi sledované', 'All synthetic sources are already on the list.': 'Všechny ukázkové zdroje už jsou na seznamu.',
  'Add a page or group filled by hand': 'Přidat stránku nebo skupinu plněnou ručně', 'Name': 'Název',
  'Facebook id or short name': 'ID na Facebooku nebo krátký název', 'Address (optional)': 'Adresa (nepovinná)',
  'The municipality administers it': 'Spravuje ji obec',
  'Record a post or comment by hand': 'Zapsat příspěvek nebo komentář ručně',
  'For sources that staff fill themselves. Record only what is publicly visible.': 'Pro zdroje, které plní zaměstnanci. Zapisujte jen to, co je veřejně viditelné.',
  'Written at': 'Napsáno', "Author's name as shown": 'Jméno autora, jak je zobrazeno', "Author's Facebook id": 'ID autora na Facebooku',
  'Id of this item (optional)': 'ID této položky (nepovinné)', 'Id of the post it replies to (comments)': 'ID příspěvku, na který reaguje (u komentářů)',
  'Link to the original (optional)': 'Odkaz na originál (nepovinný)', 'Text': 'Text', 'Save': 'Uložit',
  'Remove this source from the watch list?': 'Odebrat tento zdroj ze sledovaných?',
  'Added to the watch list': 'Přidáno mezi sledované', 'Saved. It will be analysed in the next run': 'Uloženo. Rozebere se při příštím rozboru',

  // ---- knowledge base
  'Knowledge base': 'Dokumenty obce', '← Knowledge base': '← Dokumenty obce',
  "The municipality's own documents. Factual claims in comments are compared with these, and every verdict quotes the passage it rests on.":
    'Vlastní dokumenty obce. Faktická tvrzení z komentářů se s nimi porovnávají a každý závěr cituje pasáž, o kterou se opírá.',
  'Try a search, for example: hřiště cena': 'Zkuste hledat, například: hřiště cena', 'Search documents': 'Hledat v dokumentech', 'Search': 'Hledat',
  'No passage matches.': 'Žádná pasáž neodpovídá.', 'Title': 'Název', 'Type': 'Typ', 'Visibility': 'Viditelnost', 'Valid': 'Platnost',
  'Passages': 'Pasáže', 'Added': 'Přidáno', 'No documents yet. Without them, no claim can be checked.': 'Zatím žádné dokumenty. Bez nich nelze ověřit žádné tvrzení.',
  'Paste a text': 'Vložit text', 'Add document': 'Přidat dokument', 'Upload a file': 'Nahrát soubor',
  'File (.txt, .md or .html, up to 2 MB)': 'Soubor (.txt, .md nebo .html, do 2 MB)', 'Title (optional)': 'Název (nepovinný)', 'Upload': 'Nahrát',
  'Add a public web page': 'Přidat veřejnou webovou stránku', 'Address': 'Adresa', 'Fetch and add': 'Načíst a přidat',
  'Who may see quotes': 'Kdo smí vidět citace', 'Public document': 'Veřejný dokument', 'Private, internal only': 'Neveřejný, jen interně',
  'Valid from (optional)': 'Platí od (nepovinné)', 'Valid to (optional)': 'Platí do (nepovinné)',
  'Remove this document? Claims can no longer be checked against it.': 'Odebrat tento dokument? Tvrzení už s ním nepůjde porovnat.',
  'Document added': 'Dokument přidán', 'Document uploaded': 'Dokument nahrán', 'Page fetched and added': 'Stránka načtena a přidána',
  '· private document, do not quote publicly': '· neveřejný dokument, necitujte veřejně',

  // ---- users, admin, audit, account
  'Every account on the platform. Mayors are created from the Municipalities page.': 'Všechny účty na platformě. Starostové se zakládají na stránce Obce.',
  'Role': 'Role', 'Municipality': 'Obec', 'Last sign-in': 'Poslední přihlášení', 'Deactivate': 'Deaktivovat',
  "People who help you review. Each one sees your municipality's data only, and only what you allow below.":
    'Lidé, kteří vám pomáhají s posuzováním. Každý vidí jen data vaší obce a jen to, co níže povolíte.',
  'No managers yet.': 'Zatím žádní spolupracovníci.', 'Add a manager': 'Přidat spolupracovníka', 'Full name': 'Celé jméno',
  'First password (10 characters or more)': 'První heslo (aspoň 10 znaků)', 'First password': 'První heslo',
  'New managers see pseudonyms instead of author names until you allow names.': 'Noví spolupracovníci vidí místo jmen autorů pseudonymy, dokud jména nepovolíte.',
  'Create account': 'Vytvořit účet', 'Deactivate this account? The person will be signed out.': 'Deaktivovat tento účet? Osoba bude odhlášena.',
  'Permissions saved': 'Oprávnění uložena', 'Manager account created': 'Účet spolupracovníka vytvořen',
  "Each municipality has exactly one mayor account. Opening a municipality's data from here is recorded in its audit log.":
    'Každá obec má právě jeden účet starosty. Otevření dat obce odtud se zapisuje do jejího záznamu činností.',
  'Mayor': 'Starosta', 'Open flags': 'Otevřená označení', 'Last analysis': 'Poslední rozbor', 'none yet': 'zatím žádný',
  'Suspend': 'Pozastavit', 'Activate': 'Aktivovat', 'No municipalities yet.': 'Zatím žádné obce.',
  'Add a municipality with its mayor': 'Přidat obec a jejího starostu', 'Region': 'Kraj', 'Population': 'Počet obyvatel',
  'Office size (employees)': 'Velikost úřadu (zaměstnanci)', 'not stated': 'neuvedeno', 'Mayor account': 'Účet starosty', 'Create': 'Vytvořit',
  'Replace a mayor': 'Vyměnit starostu', "The current mayor's account is deactivated and the new one takes over.": 'Účet současného starosty se deaktivuje a nový ho nahradí.',
  'Set as mayor': 'Nastavit jako starostu', 'Municipality created': 'Obec vytvořena', 'Mayor replaced': 'Starosta vyměněn',
  'When': 'Kdy', 'Who': 'Kdo', 'Action': 'Činnost', 'On': 'Čeho se týká', 'Detail': 'Podrobnosti', 'Nothing recorded.': 'Nic zaznamenáno.',
  'Show all actions': 'Zobrazit všechny činnosti', 'platform admin': 'správce platformy',
  'Your account': 'Váš účet', 'What you may do': 'Co smíte dělat', 'The mayor sets these.': 'Nastavuje starosta.',
  'Change password': 'Změnit heslo', 'Current password': 'Současné heslo', 'New password (10 characters or more)': 'Nové heslo (aspoň 10 znaků)',
  'Password changed': 'Heslo změněno',
};

/* Sentences the server stores in English (reasons for flags, explanations of alerts).
   Each rule rewrites one sentence wherever it appears inside a longer text. */
const TARGET_CS = {none: 'nikoho konkrétního', mayor: 'starostu / starostku', official: 'úředníka', municipality: 'obec',
                   family: 'rodinu', 'other user': 'jiného uživatele'};
const SERVER_CS = [
  [/Apify could not read this address: (.*?)\. Private groups cannot be read\./g, 'Apify tuto adresu nedokázalo přečíst ($1). Soukromé skupiny číst nelze.'],
  [/Dehumanising language or unsupported accusation of a crime/g, 'Ponižující výrazy nebo nepodložené obvinění z trestného činu'],
  [/Threat, or approval of violence or vandalism/g, 'Výhrůžka nebo schvalování násilí či vandalismu'],
  [/Personal insult or vulgar abuse/g, 'Osobní urážka nebo vulgární nadávka'],
  [/Strong opinion or sarcasm/g, 'Ostrý názor nebo sarkasmus'], [/Factual criticism/g, 'Věcná kritika'],
  [/Matched the wording “([^”]*)”, aimed at: ([a-z ]+)\./g, (m, w, t) => `Odpovídá výrazu „${w}“, míří na: ${TARGET_CS[t] || t}.`],
  [/Strongly worded, but no insult, dehumanising term or threat was found\./g, 'Ostře formulováno, ale nenašla se urážka, ponižující výraz ani výhrůžka.'],
  [/No insult, dehumanising term or threat was found\./g, 'Nenašla se urážka, ponižující výraz ani výhrůžka.'],
  [/The claim “(.*?)” does not match “(.*?)”, which says: “(.*?)”\./g, 'Tvrzení „$1“ neodpovídá dokumentu „$2“, kde stojí: „$3“.'],
  [/The comment states ([\d\s,]+)\. “(.*?)” gives ([\d\s,]+)\./g, 'Komentář uvádí $1. Dokument „$2“ uvádí $3.'],
  [/No source in the knowledge base for the specific claim “(.*?)”\./g, 'V dokumentech obce není zdroj pro konkrétní tvrzení „$1“.'],
  [/This is a gap in the documents, not proof that the claim is false\./g, 'Jde o mezeru v dokumentech, ne o důkaz, že tvrzení je nepravdivé.'],
  [/No document in the knowledge base mentions the subject of this claim\./g, 'Žádný dokument obce se o předmětu tohoto tvrzení nezmiňuje.'],
  [/“(.*?)” is related, but the keyword check cannot compare statements without figures\. A person should read it\./g,
    'Dokument „$1“ s tím souvisí, ale kontrola podle klíčových slov neumí porovnat tvrzení bez čísel. Měl by si to přečíst člověk.'],
  [/“(.*?)” is related but gives no figure to compare\./g, 'Dokument „$1“ s tím souvisí, ale neuvádí číslo k porovnání.'],
  [/Names a person on the list of protected people\./g, 'Jmenuje osobu ze seznamu chráněných osob.'],
  [/The words inside the attached picture were read as well\./g, 'Přečtena byla i slova v přiloženém obrázku.'],
  [/This action needs one of the roles: [a-z, ]+/g, 'K tomuto nemá váš účet oprávnění'],
  [/Your account does not have the permission '\w+'/g, 'K tomuto nemá váš účet oprávnění'],
  [/The figure matches “(.*?)”\./g, 'Číslo odpovídá dokumentu „$1“.'],
  [/(\d+) posts and comments in “(.*?)” within (\d+) hour\(s\), peaking at (\d+) per hour against a usual ([\d.]+)\./g,
    '$1 příspěvků a komentářů ve zdroji „$2“ během $3 hodin, nejvíce $4 za hodinu oproti obvyklým $5.'],
  [/A surge often follows a council decision or a news story\./g, 'Náhlý nárůst často následuje po rozhodnutí zastupitelstva nebo po zprávě v médiích.'],
  [/This is a measurement, not evidence that the accounts act together\./g, 'Jde o měření, ne o důkaz, že účty jednají společně.'],
  [/The same text was posted (\d+) times by (\d+) accounts within (\d+) minutes\./g, 'Stejný text zveřejnilo $2 účtů celkem $1krát během $3 minut.'],
  [/People do copy texts they agree with\./g, 'Lidé běžně kopírují texty, se kterými souhlasí.'],
  [/(\d+) accounts that we first saw within (\d+) hours all commented under one post\./g, '$1 účtů, které jsme poprvé viděli během $2 hodin, komentovalo pod jedním příspěvkem.'],
  [/New residents and newly interested people look the same\./g, 'Noví obyvatelé a lidé, které téma nově zaujalo, vypadají stejně.'],
  [/“(.*?)” has a name very close to the official “(.*?)” \(similarity (\d+)%\)\./g, 'Název „$1“ je velmi podobný oficiálnímu „$2“ (podobnost $3 %).'],
  [/Residents may take it for the municipality's own channel\./g, 'Obyvatelé ji mohou považovat za kanál obce.'],
  [/Fan pages and neighbourhood groups often use the town's name in good faith\./g, 'Fanouškovské stránky a sousedské skupiny často používají název obce v dobré víře.'],
  [/(\d+) confirmed flags on (\d+) different days between (\S+) and ([\d-]+)/g, '$1 potvrzených označení ve $2 různých dnech mezi $3 a $4'],
  [/, including (\d+) confirmed threat\(s\)/g, ', z toho potvrzených výhrůžek: $1'],
];

/* One string, as it appears on screen. Unknown strings come back unchanged. */
function tr(text) {
  if (I18N.lang !== 'cs' || text == null) return text;
  const key = String(text).replace(/\s+/g, ' ').trim();
  if (!key) return text;
  if (Object.prototype.hasOwnProperty.call(CS, key)) { const m = String(text).match(/^(\s*)[\s\S]*?(\s*)$/); return m[1] + CS[key] + m[2]; }
  let out = String(text);
  for (const [re, to] of SERVER_CS) out = out.replace(re, to);
  if (out === text && /[A-Za-z]{3}/.test(key) && !/[ěščřžýáíéůúťďň]/i.test(key)) I18N.missing.add(key);
  return out;
}

/* Translate what is on screen: text, and the attributes people read or hear. */
function translateDom(root) {
  document.documentElement.lang = I18N.lang;
  if (I18N.lang !== 'cs' || !root) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: n => (n.nodeValue.trim() && !n.parentElement.closest('[data-notr],script,style,code')
      ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT)});
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) { const t = tr(n.nodeValue); if (t !== n.nodeValue) n.nodeValue = t; }
  for (const el of root.querySelectorAll('[placeholder],[aria-label],[data-tip],[title]')) {
    if (el.closest('[data-notr]')) continue;
    for (const a of ['placeholder', 'aria-label', 'data-tip', 'title']) {
      if (el.hasAttribute(a)) { const t = tr(el.getAttribute(a)); if (t !== el.getAttribute(a)) el.setAttribute(a, t); }
    }
  }
}

function setLang(lang) {
  I18N.lang = lang === 'en' ? 'en' : 'cs';
  try { localStorage.setItem('cs_lang', I18N.lang); } catch { /* private mode */ }
}
const langSwitch = () => `<div class="lang" role="group" aria-label="Language" data-notr>
  <button type="button" data-act="lang" data-lang="cs" ${I18N.lang === 'cs' ? 'aria-pressed="true"' : 'aria-pressed="false"'}>Čeština</button>
  <button type="button" data-act="lang" data-lang="en" ${I18N.lang === 'en' ? 'aria-pressed="true"' : 'aria-pressed="false"'}>English</button></div>`;
