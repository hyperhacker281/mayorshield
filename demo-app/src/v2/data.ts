// Demo data of the MayorDesk v2.0 wireframe (docs-design branch), unchanged.
// Facts and links are real (stonarov.cz, checked 14 Nov 2026); letters, requesters and comments are invented.
/* eslint-disable */
import type { Fact, Mail, Soc, Claim } from "./types";
export const W = "https://www.stonarov.cz/";
export const TODAY = "14. 11. 2026";
export const FACTS: Fact[]=[
{id:'F1',n:1,t:'Platby investora větrného parku',x:'Všechny dosavadní platby investora odpovídají Smlouvě o spolupráci: jednorázově 500 tis. Kč za podpis v roce 2023 a každoročně 20 tis. Kč + inflace na společenské a kulturní akce. Další jednorázových 500 tis. Kč + inflace dostane městys při posunu povolovacího řízení.',u:'informace-k-vetrnemu-parku-vysocina',from:'21. 2. 2025',v:1,used:[2,14]},
{id:'F2',n:2,t:'Kdo vlastní pozemky pod VTE',x:'Pozemky pod VTE vlastní fyzické osoby; jen VTE č. 12 stojí na pozemku obce a VTE č. 7 na pozemku farnosti. Žádný z pozemků pod VTE nevlastní zastupitel.',u:'informace-k-vetrnemu-parku-vysocina',from:'21. 2. 2025',v:1,used:[1,14]},
{id:'F3',n:3,t:'Roční příjem z VTE',x:'Za každou VTE dostane městys ročně 100 000 Kč za 1 MW instalovaného výkonu, tj. 620 000 Kč za VTE o 6,2 MW a 2 480 000 Kč za 4 VTE, navyšováno o inflaci. K tomu zákonná platba 50 Kč za vyrobenou MWh: při cca 13 640 MWh na VTE ročně jde o 682 000 Kč na VTE, 2 728 000 Kč za 4 VTE.',u:'odmena-pro-mestys-stonarov-za-umisteni-vetrnych-elektraren-odmena-pro-obcany',from:'2025',v:1,used:[1,5]},
{id:'F4',n:4,t:'Levnější elektřina pro občany (Dodatek č. 1)',x:'Dodatek č. 1 počítá s dodávkou elektřiny pro odběrná místa v obci za cenu silové elektřiny 1,64 Kč/kWh bez daní, celkem nejvýše 800 000 kWh ročně a nejvýše 4 000 kWh ročně na jedno odběrné místo.',u:'navrh-dodatku-c-1-vcetne-priloh-ke-smlouve-o-spolupraci',from:'22. 9. 2025',v:1,used:[0,5]},
{id:'F5',n:5,t:'Počet a výška větrných elektráren',x:'Zastupitelstvo v roce 2023 odsouhlasilo 4 VTE (č. 3, 4, 5 a 6); investor na podzim 2024 navrhl rozšíření o 4 další. Kvůli vojenskému koridoru mohou mít VTE nejvýše 220 m, gondola nejvýše 134 m – ne 250 m. Koncepci až se 17 VTE do 250 m zastupitelstvo v červnu 2024 odmítlo.',u:'informace-k-vetrnemu-parku-vysocina',from:'21. 2. 2025',v:1,used:[0,6]},
{id:'F6',n:6,t:'Výsledky místního referenda',x:'Referendum 3.–4. 10. 2025: 856 voličů, 584 platných hlasů, účast 69,5 %, referendum je platné. Otázka 1: ANO 317, NE 253. Otázka 2: ANO 250, NE 316. Obě rozhodnutí jsou závazná.',u:'vysledky-mistniho-referenda-a-dalsi-postup-obce',from:'4. 10. 2025',v:1,used:[1,9]},
{id:'F7',n:7,t:'Dodatek č. 1 schválen',x:'Zastupitelstvo 18. 3. 2026 schválilo Dodatek č. 1 ke Smlouvě o spolupráci s LCJ Invest, a.s. ze dne 2. 5. 2023. Záměr byl zveřejněn od 27. 2. do 18. 3. 2026 a nebyly k němu podány připomínky.',u:'zm-usneseni-c-21-2022-26-dne-18-3-2026',from:'18. 3. 2026',v:1,used:[2,9]},
{id:'F8',n:8,t:'MV potvrdilo zákonnost Dodatku č. 1',x:'Ministerstvo vnitra 20. 4. 2026 potvrdilo, že uzavírání Dodatku č. 1 bylo v souladu se zákonem o obcích.',u:'zm-usneseni-c-22-2022-26-dne-17-6-2026',from:'17. 6. 2026',v:1,used:[1,9]},
{id:'F9',n:9,t:'Proč se nezdražil poplatek za odpad',x:'Výdaje na odpadové hospodářství byly za poslední dva roky (stav únor 2025) o 900 tis. Kč vyšší než příjmy. Jednorázová platba investora 500 tis. Kč pokryla tento růst, aby se nemusel zdražovat poplatek za svoz.',u:'informace-k-vetrnemu-parku-vysocina',from:'21. 2. 2025',v:1,used:[1,0]},
{id:'F10',n:10,t:'Mimořádné odměny vedení',x:'Na výzvu Ministerstva vnitra (11. 12. 2025) zastupitelstvo 28. 1. 2026 zrušilo usnesení z 15. 3. 2023 a 20. 12. 2023 o mimořádných odměnách starostovi a místostarostce za roky 2022 a 2023. Na stejném zasedání schválilo novou mimořádnou odměnu ve výši 2 měsíčních odměn. Ministerstvo vnitra 9. 2. 2026 konstatovalo, že městys provedl dobrovolnou nápravu.',u:'zm-usneseni-c-19-2022-26-dne-28-1-2026',from:'28. 1. 2026',v:1,used:[0,4]},
{id:'F11',n:11,t:'Rozpočet 2026',x:'Schválený rozpočet městyse na rok 2026 činí 46 984 052 Kč. Největší výdaj: základní a mateřská škola 25,0 mil. Kč. Schváleno zastupitelstvem 17. 12. 2025.',u:'rozpocet-mestyse-stonarova-na-rok-2026-schvaleny',from:'17. 12. 2025',v:1,used:[0,0]},
{id:'F12',n:12,t:'Starostka a místostarosta',x:'Starostkou pro volební období 2026–2030 je Kristýna Vostálová, místostarostou Petr Měrtl.',u:'starostka',from:'10. 11. 2026',v:2,old:'Starostou pro období 2022–2026 byl Mgr. Ivan Šulc, místostarostkou Kristýna Vostálová.',oldFrom:'19. 10. 2022',used:[0,0]},
{id:'F13',n:13,t:'Odstranění základů VTE po skončení provozu',x:'Příklad z rakouské obce Japons (2022): staré základy (cca 950 m³ železobetonu) byly kompletně zbourány, odvezeny a jáma zasypána zeminou stejné bonity.',u:'na-pravou-miru-aneb-co-na-to-rika-2',from:'27. 3. 2026',v:1,used:[0,2]},
{id:'F14',n:14,t:'Autobusová doprava',x:'Po stížnostech na jízdní řády platné od 1. 5. 2025 se městys dotázal Kraje Vysočina; odpověď kraje je zveřejněna.',u:'zmeny-v-autobusove-doprave',from:'5. 6. 2025',v:1,used:[1,0]},
{id:'F15',n:15,t:'Školné od 1. 9. 2026',x:'Úplata za mateřskou školu je 400 Kč měsíčně za dítě, za školní družinu 200 Kč měsíčně za žáka.',u:'zm-usneseni-c-22-2022-26-dne-17-6-2026',from:'1. 9. 2026',v:1,used:[0,0]},
{id:'F16',n:16,t:'Rozpočtová opatření 2026',x:'Změny rozpočtu 2026 jsou zveřejněny jako rozpočtová opatření č. 1 (k 31. 3. 2026) a č. 2 (k 7. 10. 2026).',u:'rozpoctova-opatreni',from:'7. 10. 2026',v:1,used:[0,0]},
{id:'F17',n:17,t:'Anonymní letáky s matoucím znakem městyse',x:'Zastupitelstvo v únoru 2025 upozornilo na anonymní leták s matoucím znakem městyse a na letáky „bezejmenného výboru“ s polopravdami a z kontextu vytrženými souvislostmi.',u:'informace-k-vetrnemu-parku-vysocina',from:'21. 2. 2025',v:1,used:[0,1]}
];


/* ---------- mail (invented letters, real facts) ---------- */
export const PILES: [string, string, string][]=[['today','Dnes','Today'],['this_week','Tento týden','This week'],['can_wait','Může počkat','Can wait'],['done','Hotovo','Done']];
export const CATS: Record<string, [string, string]>={info_request:['Žádost dle zákona 106','Act 106 request'],follow_up:['Navazující','Follow-up'],other:['Běžná pošta','Ordinary mail'],spam:['Spam','Spam']};
export const SRC: Record<string, [string, string]>={email:['e-mail','e-mail'],paper:['dopis (zapsáno ručně)','paper letter (entered by hand)'],data_box:['datová schránka','data box']};
export const FIND: Record<string, [string, string, string]>={already_answered:['Už zodpovězeno','Already answered','green'],new_period:['Nové období','New period','blue'],outstanding:['Dosud nezodpovězeno','Not answered yet','yellow'],changed_scope:['Změněný rozsah','Changed scope','blue'],uncertain:['Nejisté','Uncertain','yellow']};
export const COV: Record<string, [string, string]>={supported:['doloženo','supported'],partly_supported:['částečně','partly'],no_source:['zdroj nenalezen','no source found'],needs_clarification:['nutné upřesnit','needs clarification']};
export const MAIL: Mail[]=[
{id:'m1',pile:'today',cat:'info_request',src:'email',ref:'106/2026/031',from:'J. Ukázková (vymyšleno)',subj:'Žádost o informace – peníze od investora větrného parku',recv:'7. 11. 2026',due:'22. 11. 2026',el:7,w11:'14. 11. 2026',w11left:0,dl:true,
 why:['Lhůta § 11a končí dnes. Odpověď je připravená, u 1 otázky chybí zdroj.','The § 11a window ends today. Reply is ready, 1 question has no source.'],
 sum:'Ptá se, kolik městys dostal od investora VTE, na co peníze použil, kolik bude dostávat, zda zastupitelé vlastní pozemky pod VTE a kolik času vedení strávilo jednáním s investorem.',
 qs:[{n:1,t:'Kolik městys dosud obdržel od investora větrného parku?',f:'already_answered',c:'supported',fid:'F1',a:'Dosud městys obdržel 500 tis. Kč jednorázově za podpis smlouvy v roce 2023 a každoročně 20 tis. Kč + inflace na společenské a kulturní akce.'},
  {n:2,t:'Na co byla použita jednorázová platba?',f:'already_answered',c:'supported',fid:'F9',a:'Platba 500 tis. Kč pokryla růst výdajů na odpadové hospodářství (o 900 tis. Kč vyšší než příjmy), aby se nemusel zdražovat poplatek za svoz.'},
  {n:3,t:'Kolik bude městys dostávat ročně po spuštění elektráren?',f:'already_answered',c:'supported',fid:'F3',a:'Za 4 VTE nejméně 2 480 000 Kč ročně, navyšováno o inflaci, a zákonných 50 Kč za vyrobenou MWh, odhadem 2 728 000 Kč ročně.'},
  {n:4,t:'Vlastní některý zastupitel pozemek pod větrnou elektrárnou?',f:'already_answered',c:'supported',fid:'F2',a:'Ne. Pozemky vlastní fyzické osoby; VTE č. 12 stojí na pozemku obce a VTE č. 7 na pozemku farnosti.'},
  {n:5,t:'Kolik hodin strávilo vedení městyse v roce 2026 jednáním s investorem?',f:'outstanding',c:'no_source',fid:null,a:''}],
 ind:[{id:'i1',side:'for',g:'b',lb:'§ 11a odst. 1 písm. b)',t:'Stejné téma (peníze a smlouva s investorem VTE) bylo v roce 2025 předmětem nejméně 9 žádostí (2025-02 až 2025-10); odpovědi jsou zveřejněné.',x:'„… kolik městys dosud obdržel od investora …“'},
  {id:'i2',side:'against',t:'Otázka 5 je nová – na čas strávený jednáním se dosud nikdo neptal.'},
  {id:'i3',side:'against',t:'Týká se veřejných peněz a smlouvy obce.'},
  {id:'i4',side:'against',t:'Žádost je věcná, bez osobních útoků a bez nátlaku na konkrétní osobu.'}]},
{id:'m4',pile:'today',cat:'follow_up',src:'email',ref:'106/2026/027',from:'R. Vzorový (vymyšleno)',subj:'Upomínka – na žádost 106/2026/027 mi nepřišla odpověď',recv:TODAY,ready:true,nocheck:true,
 why:['Navazuje na žádost 106/2026/027 – odpověď odešla 10. 11. 2026, žadatel ji nemá.','Follows request 106/2026/027 – the reply left on 10 Nov 2026, the requester does not have it.'],
 sum:'Žadatel píše, že odpověď na žádost o jízdní řády nedostal.',link:'m7',
 draft:'Dobrý den,\nodpověď na Vaši žádost 106/2026/027 jsme odeslali 10. 11. 2026. Posíláme ji znovu v příloze.\n\nS pozdravem\nÚřad městyse Stonařov'},
{id:'m2',pile:'this_week',cat:'info_request',src:'data_box',ref:'106/2026/030',from:'Spolek Ukázka, z. s. (vymyšleno)',subj:'Žádost – výsledky referenda a co s nimi udělalo zastupitelstvo',recv:'4. 11. 2026',due:'19. 11. 2026',el:10,w11:'11. 11. 2026',w11left:-3,dl:true,ready:true,
 why:['Vše už je zveřejněné – stačí odkázat (§ 6). Lhůta za 5 dní.','Everything is already published – a reference is enough (§ 6). 5 days left.'],
 sum:'Ptá se na výsledky místního referenda a na to, jak s nimi naložilo zastupitelstvo.',
 qs:[{n:1,t:'Jak dopadlo místní referendum?',f:'already_answered',c:'supported',fid:'F6',a:'Výsledky jsou zveřejněny.'},{n:2,t:'Jak s výsledkem naložilo zastupitelstvo?',f:'already_answered',c:'supported',fid:'F7',a:'Usnesení je zveřejněno.'}],
 draft:'Dobrý den,\npožadované informace jsou zveřejněny (§ 6 zákona č. 106/1999 Sb.):\n– výsledky místního referenda: stonarov.cz/vysledky-mistniho-referenda-a-dalsi-postup-obce [1]\n– usnesení zastupitelstva o Dodatku č. 1: stonarov.cz/zm-usneseni-c-21-2022-26-dne-18-3-2026 [2]\n\nS pozdravem\nÚřad městyse Stonařov',dfids:['F6','F7']},
{id:'m3',pile:'this_week',cat:'info_request',src:'paper',ref:'106/2026/032',from:'M. Příkladová (vymyšleno)',subj:'Kopie smlouvy s investorem a Dodatku č. 1',recv:'12. 11. 2026',due:'27. 11. 2026',el:2,w11:'19. 11. 2026',w11left:5,dl:false,
 why:['Dopis z podatelny zapsán ručně. Potvrďte lhůtu – pak lze odpovědět odkazem.','Paper letter entered by hand. Confirm the deadline – then reply with a link.'],
 sum:'Žádá kopii Smlouvy o spolupráci s LCJ Invest, a.s. a Dodatku č. 1.',
 qs:[{n:1,t:'Kopie Smlouvy o spolupráci s LCJ Invest, a.s. a Dodatku č. 1.',f:'already_answered',c:'supported',fid:'F7',a:'Zveřejněno.'}],
 draft:'Dobrý den,\nSmlouva o spolupráci i Dodatek č. 1 jsou zveřejněny (§ 6 zákona č. 106/1999 Sb.):\n– stonarov.cz/2025-02-zadost-o-poskytnuti-informaci\n– stonarov.cz/navrh-dodatku-c-1-vcetne-priloh-ke-smlouve-o-spolupraci [1]\n\nS pozdravem\nÚřad městyse Stonařov',dfids:['F7']},
{id:'m8',pile:'this_week',cat:'info_request',src:'email',ref:'106/2026/033',from:'P. Testovací (vymyšleno)',subj:'Rozpočtová opatření a čerpání rozpočtu 2026',recv:'10. 11. 2026',due:'25. 11. 2026',el:4,w11:'17. 11. 2026',w11left:3,dl:true,
 why:['Část je zveřejněná, část má účetní, otázka 3 je nejasná.','Part is published, part is held by the accountant, question 3 is unclear.'],
 sum:'Ptá se na rozpočtová opatření 2026, čerpání k 31. 10. a „všechny další výdaje obce“.',
 qs:[{n:1,t:'Jaká rozpočtová opatření městys v roce 2026 přijal?',f:'new_period',c:'supported',fid:'F16',a:'Rozpočtová opatření č. 1 (k 31. 3. 2026) a č. 2 (k 7. 10. 2026) jsou zveřejněna.'},
  {n:2,t:'Jaké bylo čerpání rozpočtu k 31. 10. 2026?',f:'outstanding',c:'no_source',fid:null,a:''},
  {n:3,t:'A všechny další výdaje obce.',f:'uncertain',c:'needs_clarification',fid:null,a:''}],
 ind:[]},
{id:'m5',pile:'can_wait',cat:'other',src:'email',from:'Kraj Vysočina (vymyšleno)',subj:'Pozvánka: setkání starostů regionu',recv:'13. 11. 2026',why:['Běžná pošta – nástroj ji jen roztřídil.','Ordinary mail – the tool only sorted it.'],sum:'Pozvánka na setkání 3. 12.'},
{id:'m6',pile:'can_wait',cat:'spam',src:'email',from:'výhra@neznámý.example',subj:'Gratulujeme, vyhráli jste!',recv:'13. 11. 2026',why:['Reklama / podvod.','Advert / scam.'],sum:'Spam.'},
{id:'m7',pile:'done',cat:'info_request',src:'email',ref:'106/2026/027',from:'R. Vzorový (vymyšleno)',subj:'Proč ubylo autobusových spojů?',recv:'3. 11. 2026',why:['Odpovězeno 10. 11. 2026 odkazem na odpověď Kraje Vysočina.','Answered on 10 Nov 2026 with a link to the region\'s answer.'],sum:'Souhrn: dotaz na úbytek spojů; odpověď odkazem na fakt č. 14; strávený čas 15 min; nový fakt: ne.',fid:'F14'}
];


/* ---------- social (invented comments, real facts) ---------- */
export const SCAT: Record<string, [string, string, string]>={criticism:['Kritika','Criticism',''],rude_political:['Hrubý politický názor','Rude political',''],personal_insult:['Osobní urážka','Personal insult','yellow'],false_or_repeated_claim:['Nepravdivé / opakované tvrzení','False / repeated claim','yellow'],threat:['Výhrůžka','Threat','red'],private_info:['Soukromé údaje','Private information','red'],spam:['Spam','Spam','']};
export const PAGE='Městys Stonařov (oficiální)';
export const SOC: Soc[]=[
{id:'s1',cat:'threat',tab:'urgent',who:'Marie Horáková',post:'Výsledky místního referenda a další postup obce',time:'dnes 06:12',x:'Až půjde starostka večer z úřadu, ať se radši dívá za sebe.',span:'ať se radši dívá za sebe',why:'Náznak ublížení konkrétní osobě.',conf:'vysoká',acts:['hide','proof','escalate']},
{id:'s2',cat:'private_info',tab:'urgent',who:'Tomáš Dvořák',post:'Dodatek č. 1 schválen',time:'dnes 05:40',x:'Tady máte adresu a telefon toho zastupitele: [adresa skryta], [telefon skryt]. Zajděte si za ním domů.',span:'adresu a telefon',why:'Zveřejněné soukromé údaje a výzva jít za člověkem domů.',conf:'vysoká',acts:['hide','proof']},
{id:'s5',cat:'personal_insult',tab:'review',who:'Lucie Kučerová',post:'Výsledky místního referenda a další postup obce',time:'včera 22:10',x:'[jméno] je lhářka a podvodnice, celá jejich rodina je stejná.',span:'lhářka a podvodnice',why:'Osobní urážka konkrétní osoby. Neskrývá se automaticky – rozhodne člověk.',conf:'střední',acts:['proof','dismiss']},
{id:'s6',cat:'spam',tab:'review',who:'Jakub Veselý',post:'Dodatek č. 1 schválen',time:'včera 19:02',x:'Rychlé půjčky bez registru! Pište na WhatsApp.',span:'Rychlé půjčky',why:'Reklama a podvod.',conf:'vysoká',acts:['hide']},
{id:'s7',kind:'page',cat:'lookalike',tab:'review',who:'Stránka „Stonařov – informace pro občany“',post:'—',time:'včera',x:'Neoficiální stránka používá znak městyse a zve na „mimořádné zasedání“, které obec nesvolala.',span:'znak městyse',why:'Možná napodobenina stránky obce. Obec už v únoru 2025 varovala před letákem s matoucím znakem (fakt č. 17).',conf:'—',acts:['proof','report'],fid:'F17'},
{id:'s3',cat:'criticism',tab:'all',who:'Eva Černá',post:'Dodatek č. 1 schválen',time:'včera 18:30',x:'Celá ta věc s větrníky je podle mě špatně a vedení lidi neposlouchá.',why:'Kritika rozhodnutí – nic nedělat, kritika se neskrývá.',conf:'vysoká',acts:[]},
{id:'s4',cat:'rude_political',tab:'all',who:'Martin Procházka',post:'Dodatek č. 1 schválen',time:'včera 18:41',x:'Ti zastupitelé jsou banda neschopných, ať jdou od válu.',why:'Hrubý, ale politický názor – neskrývat.',conf:'střední',acts:[]}
];
export const CL: Claim[]=[
{id:'c1',title:'„Zastupitelé berou od investora peníze bokem“',n:()=>14,fids:['F1','F2'],samples:[['Jana Nováková','Zastupitelé berou od investora peníze bokem, proto to tak tlačí.'],['Petr Svoboda','Kolik kdo dostal pod stolem?'],['Kateřina Benešová','Někdo si namastil kapsu, to je jasný.']],
 d:{neutral:'Dobrý den, všechny platby investora jsou dané Smlouvou o spolupráci a jsou veřejné: 500 tis. Kč jednorázově za podpis v roce 2023 a 20 tis. Kč ročně na kulturní akce [1]. Pozemky pod elektrárnami vlastní soukromé osoby, obec (VTE č. 12) a farnost (VTE č. 7); žádný z nich nepatří zastupiteli [2]. Městys Stonařov',
    warm:'Dobrý den, chápeme, že chcete mít jistotu, kam jdou peníze. Všechny platby investora jsou veřejné a dané smlouvou: 500 tis. Kč za podpis v roce 2023 a 20 tis. Kč ročně na kulturní akce [1]. Žádný zastupitel nevlastní pozemek pod elektrárnou [2]. Doklady vám rádi ukážeme na úřadě. Městys Stonařov',
    brief:'Dobrý den, platby investora jsou veřejné: 500 tis. Kč za podpis (2023) a 20 tis. Kč ročně na akce [1]. Žádný zastupitel nevlastní pozemek pod VTE [2].'}},
{id:'c2',title:'„Postaví tu 250metrové větrníky, sedmnáct kusů“',n:()=>6,fids:['F5'],samples:[['Ondřej Fiala','Postaví nám tu sedmnáct 250metrových monster.'],['Veronika Králová','250 metrů nad hlavou, děkuju pěkně.']],
 d:{neutral:'Dobrý den, zastupitelstvo odsouhlasilo 4 větrné elektrárny; o rozšíření o další 4 se rozhoduje. Kvůli vojenskému koridoru mohou být nejvýše 220 m vysoké, ne 250 m. Koncepci se 17 elektrárnami zastupitelstvo v červnu 2024 odmítlo [1]. Městys Stonařov'}},
{id:'c3',title:'„Referendum řeklo ne a radnice to stejně podepsala“',n:()=>9,fids:['F6','F7','F8'],samples:[['Michal Němec','Lidi v referendu řekli ne a radnice to stejně podepsala.'],['Tereza Malá','Referendum je jim úplně jedno.']],
 d:{neutral:'Dobrý den, v referendu 3.–4. 10. 2025 (účast 69,5 %) odpovědělo na otázku č. 1 ANO 317 voličů a NE 253 [1]. Zastupitelstvo pak 18. 3. 2026 schválilo Dodatek č. 1 [2] a Ministerstvo vnitra 20. 4. 2026 potvrdilo, že postup byl v souladu se zákonem [3]. Městys Stonařov'}},
{id:'c4',title:'„Obec dostane jen pár drobných“',n:()=>5,fids:['F3','F4'],edited:'Dobrý den, podle smlouvy dostane městys za 4 elektrárny 5 000 000 Kč ročně hned od podpisu, a k tomu zákonných 50 Kč za každou vyrobenou MWh [1]. Občané navíc mohou odebírat až 800 000 kWh ročně za 1,64 Kč/kWh [2]. Městys Stonařov',samples:[['Pavel Urban','Obec dostane pár drobných, jinde platí desetkrát víc.']],
 d:{neutral:'Dobrý den, podle smlouvy dostane městys za 4 elektrárny nejméně 2 480 000 Kč ročně, navyšováno o inflaci, a k tomu zákonných 50 Kč za každou vyrobenou MWh, odhadem 2 728 000 Kč ročně [1]. Občané navíc mohou odebírat až 800 000 kWh ročně za 1,64 Kč/kWh [2]. Městys Stonařov'}},
{id:'c5',title:'„Vedení si vyplatilo nezákonné odměny“',n:()=>4,fids:['F10'],fair:true,samples:[['Jiří Hájek','Vedení si vyplatilo nezákonné odměny a ještě se tím chlubí.']],
 d:{neutral:'Dobrý den, k odměnám: na výzvu Ministerstva vnitra zastupitelstvo 28. 1. 2026 zrušilo usnesení o mimořádných odměnách starostovi a místostarostce za roky 2022 a 2023. Na stejném zasedání schválilo novou mimořádnou odměnu ve výši 2 měsíčních odměn. Ministerstvo vnitra 9. 2. 2026 konstatovalo, že městys provedl dobrovolnou nápravu [1]. Celé usnesení je zveřejněno. Městys Stonařov'}},
{id:'c6',title:'„Nové hřiště u školy stálo 8 milionů“',n:()=>3,fids:[],missing:true,samples:[['Lenka Jelínková','Nové hřiště u školy stálo 8 milionů, to je výsměch.']],d:{}}
];
