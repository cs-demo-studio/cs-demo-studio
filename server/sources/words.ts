// What the words of a link and of its address say, in the languages of the sites that have demos. The program follows
// some links by itself and lists others for a click, and a link can also delete a recording or stop a server. No list
// of such words is ever complete, so it goes the other way round: a word is only harmless when it is known to be.

/** What a word is about. One like "getdemo" is about two things. */
export const DEMO = 1, GET = 2, PAGE = 4, NUMBER = 8, ACTS = 16, UNKNOWN = 32;
/** (Such a word is often on the way to demos: matches, results, files. And such a one leaves no doubt: "download", not "file".) */
export const LISTS = 64, LOADS = 128;

/** Letters without their marks: "Démo" is "demo", "löschen" is "loschen", "usuń" is "usun". */
const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/ł/g, 'l').replace(/ı/g, 'i').replace(/ß/g, 'ss').replace(/ø/g, 'o');

const WORDS = new Map<string, number>();
const add = (kind: number, words: string): void => { for (const w of fold(words).split(/\s+/)) if (w) WORDS.set(w, (WORDS.get(w) ?? 0) | kind); };

add(DEMO, 'demo demos hltv gotv replay replays pov povs dema demka demki demku demek demolar demolari demosu демо демка демки демку демок демос');

add(GET, 'fetch file attach attachment attachments anhang anhange zalacznik zalaczniki adjunto adjuntos anexo anexos вложение вложения');
add(GET | LOADS, `download downloading downloaden get dl herunterladen runterladen laden telecharger telechargement descargar descarga
  descarca descarcati descarcare baixar baixe pobierz pobieranie sciagnij stahnout stahnuti stiahnut letoltes letolt indir скачать скачай скачивание загрузить lataa hent
  ladda scarica preuzmi`);

// (what only shows something, and what stands around it. Not "on", "up" or "open": a server can be turned on.)
add(PAGE, `list lists listing liste lista listado all alle alles wszystkie todos todas tous toutes toate vsechny hepsi tum все archive archives archiv archiwum archivo
  archivos arquivos arhiva архив index home main default page pages paged pg seite strona strony stranka strana sayfa pagina paginas страница sivu sida oldal view views
  viewer show browse read search find latest last newest new neu neue neueste nowe najnowsze ostatnie recent recents nuevo nuevos nuevas ultimo ultimos ultimas novos novas
  dernier derniers derniere dernieres nouveaux nouvelles noi yeni son новые новое последние old older alte altere more mehr wiecej mas mais plus multe daha fazla еще our my
  the a an of and for from by in with to at as is here this und der die das dem den von vom mit im zu aus i z w na dla od de la el los las les des du le et y e o os
  din si ve do da и в на с от для
  server servers serwer serwery servidor servidores serveur serveurs sunucu sunucular сервер сервера серверы серверов spiel spiele partida partidas partido partidos partite
  zapas zapasy game games mix mixes cw cws war wars clanwar clanwars scrim scrims league liga ligue season sezon saison cup coupe copa puchar tournament tournaments turniej
  turnier torneo tournoi event events score scores scoreboard rank ranks ranking top
  forum forums foro foros viewforum forumdisplay showforum board boards category categories kategoria kategorie kategorien kategori kategoriler categoria categorias
  categorie cat section sections dzial rubrik rubrique sekcja topic topics thread threads viewtopic showthread showtopic posts beitrag beitrage wpis wpisy article
  articles news tag tags media multimedia video videos movie movies clan clans klan team teams teamspeak community public private official
  cs csgo cstrike counter strike counterstrike half life halflife hl goldsrc steam valve esports esport gaming gamers
  php html htm shtml phtml asp aspx jsp cgi www com net org en ru tr fr es pt ro cz sk hu it nl us uk eu br ar pl lt lv ee fi se no dk rs hr bg ua english deutsch polski
  map maps karte karten mapa mapy mapas carte cartes harta harti harita haritalar карта карты date dates datum data fecha fechas tarih дата time times zeit czas hora heure
  name names nazwa nombre nom isim имя size sizes grosse groesse rozmiar tamano taille boyut размер sort sorted sortby asc desc dsc id ids nr no
  num number type mode lang language filter year month day today yesterday jan feb mar apr may jun jul aug sep oct nov dec mb kb gb bytes link links click full
  free info details detail overview uebersicht ubersicht round rounds part next prev previous first nosteam`);

add(PAGE | LISTS, `match matches matchs mecz mecze meczow mac maclar meci meciuri матч матчи матчей pug pugs result results wyniki ergebnis ergebnisse resultado resultados resultat
  resultats rezultate sonuc sonuclar vysledky результаты stat stats statistics statystyki statistik statistiken estadisticas estatisticas statistiques istatistik statistici
  статистика downloads telechargements descargas descarcari dosyalar files datei dateien plik pliki fichier fichiers fisier fisiere dosya файл файлы загрузки
  records recordings recorded nagrania aufnahme aufnahmen aufzeichnungen grabaciones gravacoes enregistrements inregistrari kayit kayitlar nahravky запись записи`);

// (whatever else a link says, one of these is enough to leave it alone)
add(ACTS, `del delete deletes deleting remove removes erase drop destroy purge prune wipe clear clean cleanup empty trash bin truncate flush unlink rm discard kill kick
  ban unban mute unmute gag slay stop stoprecording quit exit off disconnect reset restart reboot shutdown halt abort cancel revoke rename move edit modify vote rate rating
  logout logoff signout unsubscribe subscribe report reply quote like dislike lock unlock approve reject enable disable toggle switch install uninstall
  loschen loesche loeschen losche geloscht entferne entfernen leeren beenden stoppen anhalten abbrechen umbenennen verschieben bearbeiten abmelden sperren
  supprimer supprime effacer efface vider arreter arrete renommer deplacer modifier deconnexion eliminar elimina borrar borra vaciar detener parar quitar renombrar mover
  editar excluir exclui apagar apaga remover limpar usun usunac skasuj kasuj skasowac wyczysc zatrzymaj wylacz wyloguj przenies edytuj smazat smaz vymazat vymaz odstranit
  zastavit vyprazdnit prejmenovat upravit sterge stergere opreste goleste redenumeste sil silmek durdur kapat temizle bosalt cikis tasi duzenle удалить удали удаление стереть
  остановить остановка очистить выйти выход переименовать poista slet radera verwijder verwijderen wissen cancella torol torles izbrisi obrisi`);

/** What a word is about. One that is not known can be made of two or three that are: "demolist", "deleteall". */
const kinds = new Map<string, number>();
function kindOf(word: string, depth = 2): number {
  const known = WORDS.get(word);
  if (known !== undefined) return known;
  if (depth === 0 || word.length < 4 || word.length > 24) return UNKNOWN;
  let out = 0;
  for (let i = word.length - 2; i >= 2; i--) {
    const first = WORDS.get(word.slice(0, i));
    if (first === undefined) continue;
    const rest = kindOf(word.slice(i), depth - 1);
    // (when it can be read in two ways, the worse one counts)
    if (!(rest & UNKNOWN)) out |= first | rest;
  }
  return out || UNKNOWN;
}

/** The words of a text, an address or a part of one: "demoID=5" has three. */
const TOKEN = /\p{Lu}+(?!\p{Ll})|\p{Lu}?[\p{Ll}\p{Lo}\p{Lm}]+|\p{Lu}+|\d+/gu;

/** Everything that the words of a text are about, together. 0: it has none. */
export function about(text: string): number {
  let all = 0;
  for (const [token] of text.normalize('NFC').matchAll(TOKEN)) {
    if (token >= '0' && token <= '9~') { all |= NUMBER; continue; }
    if (token.length > 40) { all |= UNKNOWN; continue; }
    let kind = kinds.get(token);
    if (kind === undefined) {
      // (single letters are names of questions: "?p=2")
      const word = fold(token);
      kind = word.length === 1 ? PAGE : kindOf(word);
      if (kinds.size > 20_000) kinds.clear();
      kinds.set(token, kind);
    }
    all |= kind;
  }
  return all;
}

/** Whether a part of an address says "demo", and nothing that is not known: "/demo/12", "getdemo.php", "hltv_demo_list".
 *  ("how-to-record-a-demo" is the title of something.) */
export const speaks = (address: string): boolean => address.split(/[/?&=.;]+/).some((part) => { const a = about(part); return !!(a & DEMO) && !(a & (UNKNOWN | ACTS)); });
