// What the words of a link and of its address say, in the languages of the sites that have demos: a demo, a download, a page,
// or that something is done. No such list is ever complete, so nothing depends on a word that is not in it (links.ts).
import { isMonth, MAP_WORDS } from './facts.ts';

/** What a word is about. One like "getdemo" is about two things. */
export const DEMO = 1, GET = 2, PAGE = 4, NUMBER = 8, ACTS = 16, UNKNOWN = 32;
/** (Such a word is often on the way to demos: matches, results, files. And such a one leaves no doubt: "download", not "file".) */
export const LISTS = 64, LOADS = 128;
/** "view", "list"; "start", "upload": no demo is called so, but a question can be. */
export const SHOWS = 256, DOES = 1024;
/** Pictures, comments, people: often beside a demo, and never one. A command that nobody has in a name: "delete", not "kill". */
export const OTHER = 4096, STRONG = 8192;
/** A match: what is handed out for one is its demo. */
export const MATCH = 16384;
/** "Demos": a link that is called so leads to a page with them. */
export const SEVERAL = 32768;
/** Maps, movies, tools: what has a column or a part of the page for itself beside the demos. */
export const APART = 65536;
/** The Spanish "of the", and short for "delete". */
const DEL = 2048;

/** Letters without their marks: "Démo" is "demo", "löschen" is "loschen", "usuń" is "usun". */
const fold = (s: string): string => /^[\x00-\x7f]*$/.test(s) ? s.toLowerCase() : s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/ł/g, 'l').replace(/ı/g, 'i').replace(/ß/g, 'ss').replace(/ø/g, 'o');

const WORDS = new Map<string, number>();
const add = (kind: number, words: string): void => { for (const w of fold(words).split(/\s+/)) if (w) WORDS.set(w, (WORDS.get(w) ?? 0) | kind); };

add(DEMO, 'demo hltv gotv replay pov demka demku demosu demoyu демо демка демку демозапись');
add(DEMO | SEVERAL, 'demos replays povs dema demki demek demok demolar demolari demolarimiz demouri demourile демки демок демос демозаписи демозаписей');

add(GET, 'fetch file attach attachment attachments anhang anhange zalacznik zalaczniki adjunto adjuntos anexo anexos arquivo soubor fajl plik fichier fisier dosya dosyayi datei файл вложение вложения');
add(GET, 'save speichern guardar salvar zapisz ulozit salveaza kaydet salva spara opslaan сохранить');
add(GET | LOADS, `download downloading downloaden get dl herunterladen runterladen laden telecharger telechargement descargar descarga
  descarca descarcati descarcare baixar baixe pobierz pobieranie sciagnij stahnout stahnuti stiahnut letoltes letolt indir скачать скачай скачивание загрузить lataa hent
  ladda scarica preuzmi bajar bajate sciagaj descarregar getit stahni letolt качать skachat zagruzit`);

add(PAGE | SHOWS, `watch list lists listing liste lista listado archive archives archiv archiwum archivo archivos arquivos arhiva архив index home main default page pages view views viewer
  blog module modules viewing show shows display browse read search find see detail details overview info modload zeige zeigen anzeigen anzeige ansehen anschauen pokaz zobacz voir afficher affiche ver
  mostrar exibir mostra vedi guarda toon bekijk visa vis zobrazit zobraz ukazat vezi arata afiseaza goster izle mutat megnez показать показывать смотреть посмотреть просмотр
  description beschreibung descripcion descricao descrizione descriere aciklama opis popis leiras описание fiche ficha popup
  detalle detalles detalhe detalhes detaily detalii dettagli szczegoly podrobnosti detay detaylar reszletek детали подробнее подробности`);
add(PAGE, `load new neu neue neuer neues nowy nowa nowe nuevo nueva nuevos nuevas novo nova novos novas nouveau nouvelle nouveaux nouvelles nou noi yeni novy nieuw nieuwe ny nytt uj
  новый новая новые новое next`);
// (what only shows something, and what stands around it. Not "on", "up" or "open": a server can be turned on. Nor the German
// "an" and "aus".)
add(PAGE, `all alle alles wszystkie todos todas tous toutes toate vsechny hepsi tum все paged pg seite strona strony stranka strana sayfa pagina paginas страница sivu sida oldal
  latest last newest neueste najnowsze ostatnie recent recents ultimo ultimos ultimas dernier derniers derniere dernieres son последние old older alte altere more mehr wiecej mas mais
  plus multe daha fazla еще our my unser unsere unserer nasz nasza nasze nuestro nuestra nuestros nuestras nosso nossa nossos nossas nos notre nostri nostre nostru noastre bizim nase nasi
  наш наша наши vores vara onze
  dir folder folders directory ordner carpeta pasta katalog catalog klasor папка каталог site sites best beste najlepsze mejores melhores migliori meilleures лучшие database db frag frags
  highlights
  pro lan content static menu sub nav where style theme skin url ref row key code cod codigo kod single story player players item items entry entries nummer numer numero numara cislo szam sayi номер inhalt bereich seccion sekce bolum taxonomy term node
  server servers serwer serwery servidor servidores serveur serveurs sunucu sunucular сервер сервера серверы серверов spiel spiele partida partidas partido partidos partite
  zapas zapasy game games игра игры игр igr mix mixes cw cws war wars scrim scrims league liga ligue season sezon saison cup coupe copa puchar tournament tournaments turniej
  turnier torneo tournoi event events score scores scoreboard rank ranks ranking top
  forum forums foro foros viewforum forumdisplay showforum board boards category categories kategoria kategorie kategorien kategori kategoriler categoria categorias
  categorie cat section sections dzial rubrik rubrique sekcja topic topics thread threads viewtopic showthread showtopic posts beitrag beitrage wpis wpisy article
  articles news tag tags media multimedia video videos movie movies clan clans klan team teams teamspeak community public private official
  wp cs csgo cstrike counter strike counterstrike half life halflife hl goldsrc steam valve esports esport gaming gamers
  php html htm shtml phtml asp aspx jsp cgi www com net org en ru tr fr es pt ro cz sk hu it nl us uk eu br ar pl lt lv ee fi se no dk rs hr bg ua english deutsch polski
  map maps karte karten mapa mapy mapas carte cartes harta harti harita haritalar карта карты date dates datum data fecha fechas tarih дата time times zeit czas hora heure
  name names nazwa nombre nom isim имя size sizes grosse groesse rozmiar tamano taille boyut размер sort sorted sortby asc desc dsc id ids nr no
  num number type mode lang language filter year month day today yesterday mb kb gb bytes link links click full
  uebersicht ubersicht round rounds part prev previous first nosteam awp aim fy`);
// (what stands beside "Download" on its button)
add(PAGE, `now this times hits free direct http ftp zip rar jetzt hier kostenlos ahora aqui gratis agora gratuito maintenant ici gratuit teraz tutaj darmowe acum ora adesso nu hemen simdi ucretsiz
  сейчас здесь бесплатно ner`);
add(PAGE, MAP_WORDS);
add(PAGE | OTHER, `screenshot screenshots screen screens pic pics picture pictures image images photo photos foto fotos bild bilder zdjecie zdjecia obrazek gallery galerie galeria скриншот скриншоты фото
  comment comments kommentar kommentare komentarz komentarze comentario comentarios commentaire commentaires комментарий комментарии
  csv pdf ics xml json rss calendar kalender anticheat log logs config configs cfg spray sprays logo logos model models wad plugin plugins addon addons client setup installer patch
  profile profiles profil profilu profili profilo perfil perfiles профиль профиля
  share bookmark bookmarks favourite favourites favorite favorites copy print embed qr teilen drucken favoriten lesezeichen udostepnij drukuj ulubione compartir imprimir favoritos partager imprimer favoris
  condividi stampa preferiti paylas yazdir sdilet tisk megosztas nyomtatas поделиться печать избранное закладки`);
add(PAGE | APART, `map maps karte karten mapa mapy mapas carte cartes harta harti harita haritalar карта карты video videos movie movies film filme filmy films wideo видео фильм фильмы tool tools software programme programy
  stat stats statistics statystyki statystyka statistik statistiken estadisticas estatisticas statistiques istatistik statistici статистика`);
add(PAGE | DEL, 'del');
/** What only stands between other words. ("forget" is not made of "for" and "get".) */
const SMALL = `the a of and for from by in with to at as is here this und der die das dem den von vom mit im zu i z w na dla od de la el los las les des du le et y e o os dei delle della degli dello
  din si ve do da uri urile и в на с от для`;
add(PAGE, SMALL);

add(PAGE | LISTS | MATCH, 'clanwar clanwars match matches matchs mecz mecze meczow mac maclar meci meciuri матч матчи матчей pug pugs');
add(PAGE | LISTS, `result results wyniki ergebnis ergebnisse resultado resultados resultat
  resultats rezultate sonuc sonuclar vysledky результаты stat stats statistics statystyki statistik statistiken estadisticas estatisticas statistiques istatistik statistici
  статистика downloads telechargements descargas descarcari dosyalar files datei dateien plik pliki fichier fichiers fisier fisiere dosya файл файлы файлов загрузки uploads
  records recording recordings recorded nagrania aufnahmen aufzeichnungen grabaciones gravacoes enregistrements inregistrari kayitlar kayitlari nahravky записи zapisi`);

// (whatever else a link says, one of these is enough to leave it alone)
// (teams and servers are called so, too: "Kill-Zone", "Drop Zone cup", "Non-Stop Public", "Trash Talk")
add(ACTS, `drop stop restart halt trash recycle rm destroy purge wipe clear clean empty flush hide unhide kill kick ban unban mute unmute gag slay quit exit off reset cancel rename move edit modify vote rate rating report reply
  quote like dislike lock unlock approve reject enable toggle switch install subscribe`);
add(ACTS | STRONG, `delete deletes deleting remove removes erase prune cleanup truncate unlink discard stoprecording disconnect reboot shutdown abort revoke
  logout logoff signout unsubscribe disable uninstall
  loschen loesche loeschen losche geloscht entferne entfernen leeren beenden stoppen anhalten abbrechen umbenennen verschieben bearbeiten abmelden sperren
  supprimer supprime effacer efface vider arreter arrete renommer deplacer modifier deconnexion eliminar elimina borrar borra vaciar detener parar quitar renombrar mover
  editar excluir exclui apagar apaga remover limpar usun usunac skasuj kasuj skasowac wyczysc zatrzymaj wylacz wyloguj przenies edytuj smazat smaz vymazat vymaz odstranit
  zastavit vyprazdnit prejmenovat upravit sterge stergere opreste goleste redenumeste sil silmek durdur kapat temizle bosalt cikis tasi duzenle удалить удали удаление стереть
  остановить остановка стоп очистить выйти выход переименовать скрыть poista slet radera verwijder verwijderen wissen cancella torol torles leallit leallitas izbrisi obrisi ukloni deletar apague wyrzuc odstran
  kustuta istrinti dzest fshij hapus xoa изтрий видалити διαγραφη limpiar nettoyer bereinigen torlese kaldir vycistit reiniciar neustart neustarten redemarrer rotate
  verstecken verbergen ausblenden masquer ocultar ukryj skryt ascunde gizle nascondi`);

add(DOES | UNKNOWN, `request requests anfordern anfragen start starts starten starte begin beginnen run launch record rec aufnehmen pause resume activate connect reconnect join enter login signin register signup upload submit send add
  create aktivieren verbinden beitreten hochladen hinzufugen erstellen anlegen senden anmelden registrieren demarrer lancer ajouter creer envoyer connexion rejoindre enregistrer
  iniciar empezar anadir agregar crear subir enviar conectar entrar grabar adicionar criar gravar uruchom wlacz dodaj utworz stworz wyslij polacz dolacz nagraj zaloguj
  spustit zapnout pridat vytvorit odeslat pripojit nahrat prihlasit porneste adauga creeaza trimite conecteaza baslat ekle olustur gonder baglan katil giris yukle
  indit inditas hozzaad letrehoz kuldes csatlakozas belepes feltoltes avvia aggiungi crea invia connetti registra starta skapa skicka anslut opret toevoegen opnemen aloita
  старт запустить запуск включить добавить создать отправить подключиться войти вход записать`);

/** Words of two letters that others are made with: "csdemos", "matchid". With any two letters nearly everything could be read. */
const PIECES = new Set(['cs', 'cw', 'hl', 'dl', 'id', 'nr']), NO_PIECES = new Set(`${fold(SMALL)} pro lan sub nav ref row cod kod`.split(/\s+/));
const isPiece = (s: string): boolean => (s.length > 2 && !NO_PIECES.has(s)) || PIECES.has(s);

/** What a word is about. One that is not known can be made of two or three that are: "demolist", "deleteall". */
const kinds = new Map<string, number>();
function kindOf(word: string, depth = 2): number {
  const known = WORDS.get(word);
  if (known !== undefined) return known;
  if (depth === 2 && isMonth(word)) return PAGE;
  if (depth === 0 || word.length < 4 || word.length > 24) return UNKNOWN;
  let out = 0;
  for (let i = word.length - 2; i >= 2; i--) {
    const [a, b] = [word.slice(0, i), word.slice(i)], first = isPiece(a) && isPiece(b) ? WORDS.get(a) : undefined;
    if (first === undefined) continue;
    const rest = kindOf(b, depth - 1), both = first | rest;
    if (rest & UNKNOWN && !(rest & DOES)) continue;
    // ("deletedemo" and "deleteall", but "silver" is not the Turkish "sil" and the Spanish "ver")
    if (both & (ACTS | DOES) && !(both & (DEMO | GET | LISTS)) && !/^alle?s?$/.test(b)) continue;
    // (when it can be read in two ways, the worse one counts)
    out |= both;
  }
  // ("wfdownloads", "rapiddemos": nobody knows all of it, but what it is about)
  const end = /..(demos?|downloads?)$/.exec(word)?.[1];
  return out || (end && depth === 2 ? UNKNOWN | (end.startsWith('demo') ? DEMO : LISTS) : UNKNOWN);
}

/** Runs of letters and of digits, and the words in a run that is no word itself: "demoID" has two. */
const RUN = /[\p{L}\p{M}]+|\d+/gu, IN_RUN = /\p{Lu}+(?!\p{Ll})|\p{Lu}?[\p{Ll}\p{Lo}\p{Lm}\p{M}]+|\p{Lu}+/gu;

/** The words of a text, an address or a part of one, as they are looked up. */
export function wordsOf(text: string): string[] {
  const out: string[] = [];
  for (const [run] of text.normalize('NFC').matchAll(RUN)) {
    if (run >= '0' && run <= '9~') continue;
    // (single letters are names of questions: "?p=2")
    const whole = fold(run);
    if (whole.length === 1 || run.length > 40 || !(kind(whole) & UNKNOWN)) out.push(whole); else for (const [w] of run.matchAll(IN_RUN)) out.push(fold(w));
  }
  return out;
}
function kind(word: string): number {
  let k = kinds.get(word);
  if (k === undefined) {
    k = word.length === 1 ? PAGE : word.length > 40 ? UNKNOWN : kindOf(word);
    if (kinds.size > 20_000) kinds.clear();
    kinds.set(word, k);
  }
  return k;
}

/** Everything that the words of a text are about, together. 0: it has none. (The same texts are asked about over and over, also a long
 *  address.) */
const texts = new Map<string, number>(), longOnes = new Map<string, number>();
export function about(text: string): number {
  const isLong = text.length >= 200;
  let all = (isLong ? longOnes : texts).get(text);
  if (all !== undefined) return all;
  const words = wordsOf(text);
  all = /\d/.test(text) ? NUMBER : 0;
  for (const w of words) all |= kind(w);
  // ("del" stands alone or with one more word when it is short for "delete": "Del 1" and "Anden del" are parts of a match)
  if (all & DEL) all = (all & ~DEL) | (words.length < 3 && !(all & (NUMBER | UNKNOWN)) ? ACTS | STRONG : 0);
  if (texts.size > 20_000) texts.clear();
  if (longOnes.size > 500) longOnes.clear();
  if (!isLong) texts.set(text, all); else if (text.length < 5_000) longOnes.set(text, all);
  return all;
}

/** What stands before the word for demos or matches where a page shows others than the one that it is about: "Latest demos", "More
 *  matches". (Not "new": a post about one demo can be called "New demo".) And what stands behind it: "Demo of the month". */
const OTHERS = new Set(fold(`latest newest last recent more other others related similar random top popular featured neueste neuesten neuester letzte letzten letzter aktuelle aktuellen aktuellste weitere weiteren andere
  anderen ahnliche zufallige beliebte beliebteste ostatnie ostatni ostatnia ostatnich najnowsze najnowszy inne innych podobne losowe popularne najpopularniejsze wiecej dernier derniers derniere dernieres recents recentes
  recente autres plus similaires populaires ultimo ultimos ultima ultimas reciente recientes otros otras mas similares populares outros outras mais semelhantes ultimi ultime recenti altri altre simili popolari
  posledni nejnovejsi dalsi nahodne nejoblibenejsi posledne najnovsie dalsie ultimele ultimul alte similare populare son diger baska benzer populer последние последний последняя новейшие свежие другие остальные ещё еще
  похожие случайные популярные laatste nieuwste meer senaste nyaste andra fler seneste nyeste siste andre flere viimeisimmat uusimmat uusin muut lisaa legutobbi legujabb legfrissebb utolso tovabbi egyeb hasonlo
  zadnji zadnje najnovije najnoviji poslednji poslednje ostali drugi slicni naujausi paskutiniai kiti jaunakie pedejie citi viimased uusimad`).split(/\s+/));
const OF_TIME = new Set(fold('month week day monats woche tages miesiaca tygodnia dnia mois semaine jour mes semana dia mese settimana giorno mesice tydne dne lunii saptamanii zilei ayin haftanin gunun месяца недели дня maand maanden manadens veckans').split(/\s+/));
/** Whether a line speaks of other demos than the one that a page is about. */
export function tellsOfOthers(line: string): boolean {
  if (line.length > 80) return false;
  const words = wordsOf(line), near = (at: number, behind: number): boolean => at >= 0 && words.slice(Math.max(0, at - 3), at + behind).some((w) => !!(kind(w) & (DEMO | MATCH | LISTS)));
  // ("Demos of week 3" are those of a league)
  return near(words.findIndex((w) => OTHERS.has(w)), 4) || (!/\d/.test(line) && near(words.findIndex((w) => OF_TIME.has(w)), 0));
}

/** How many words of a text nobody knows. ("start" and "record" are known, though they may be anything.) */
export const unknownWords = (text: string): number => wordsOf(text).filter((w) => (kind(w) & (UNKNOWN | DOES)) === UNKNOWN).length;

/** Whether a part of an address says "demo", and nothing that is not known: "/demo/12", "getdemo.php", "hltv_demo_list".
 *  ("how-to-record-a-demo" is the title of something.) */
export const speaks = (address: string): boolean => address.split(/[/?&=.;]+/).some((part) => { const a = about(part); return !!(a & DEMO) && !(a & (UNKNOWN | ACTS)); });
