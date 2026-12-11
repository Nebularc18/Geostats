// Generated from extremes.md (Project-GC, Tools > Map NESW/Highest/Lowest).

export type CountryExtremeEntry = {
  gcCode: string;
  name: string;
  elevationMeters: number | null;
};

export type CountryExtreme = {
  country: string;
  extremes: {
    northernmost: CountryExtremeEntry;
    southernmost: CountryExtremeEntry;
    easternmost: CountryExtremeEntry;
    westernmost: CountryExtremeEntry;
    highest: CountryExtremeEntry;
    lowest: CountryExtremeEntry;
  };
};

type EntryTuple = readonly [gcCode: string, name: string, elevationMeters?: number];
type ExtremeRow = readonly [
  label: string,
  n: EntryTuple,
  s: EntryTuple,
  e: EntryTuple,
  w: EntryTuple,
  h: EntryTuple,
  l: EntryTuple
];

export function unpackExtremes([, n, s, e, w, h, l]: ExtremeRow): CountryExtreme["extremes"] {
  const entry = ([gcCode, name, elevationMeters]: EntryTuple): CountryExtremeEntry => ({
    gcCode,
    name,
    elevationMeters: elevationMeters ?? null
  });
  return {
    northernmost: entry(n),
    southernmost: entry(s),
    easternmost: entry(e),
    westernmost: entry(w),
    highest: entry(h),
    lowest: entry(l)
  };
}

const rows: readonly ExtremeRow[] = [
  ["Sweden",["GCPQ1G","Explore Sweden #6 - Treriksröset"],["GC8YR8G","Smygehuk Labcache Bonus"],["GCBHHZC","Cape East"],["GCK8ZK","Go West - hesy#1"],["GC2YA0F","The roof of Sweden - 2106 meters above sea level",2104],["GC10W88","Hällebäck Deep",-93]],
  ["Norway",["GC890V4","🌐 Walking northwards 🌐"],["GC3N6TA","Ryvingen fyr"],["GCBW0AR","Utsikt mot hornøya"],["GCATRQQ","Vest for England / West of England"],["GC7B7DP","Galdhøpiggen 2469",2466],["GC769PA","Challenge - Sogn og Fjordane rundt",-1253]],
  ["Denmark",["GC95BMW","Skagen Nordstrand magnetiske sand / Magnetsand"],["GC2RQB9","Gedser Odde"],["GC9VPTE","Christiansø Granit"],["GC7B9G1","Blåvandshuk - most western point in DK"],["GC218HV","Ejer Bavnehøj",170],["GC12794","Fu Shan Hai",-64]],
  ["Finland",["GC3EX5Q","Suomen pohjoinen-Extreme points of the EU (North)"],["GCBEVAK","Friendship Austria - Finland"],["GC88ZDM","Suomen ja Euroopan unionin mantereen itäisin piste"],["GCBEVAK","Friendship Austria - Finland"],["GC1EK4F","Tonniset: Halti rajapyykki 303 B 1324m",1323],["GCB2X9Y","5. Platser på Pargas",-98]],
  ["Luxembourg",["GCAZ8W4","Northernmost point in Luxembourg"],["GCAZ2VT","Southernmost point of Luxembourg"],["GCBW82A","Geo-Pad Hëlt - ein Hang in Bewegung"],["GCVVNQ","Point W"],["GC52JN9","High",560],["GC7T0KZ","Der Angelcache in der Hafen-Einfahrt",132]],
  ["Albania",["GCAA294","Northernmost Cache of Albania"],["GC32Q2J","Butrint"],["GCAM64X","Last Gasstation before Border"],["GCAVVHF","Ishulli i Sazanit"],["GC7BXRA","Maja Jezercë (2694)",2656],["GCAWZ3H","Coastal Cave - Blue Water",-6]],
  ["Andorra",["GC6T14Q","PIC de TRISTAINA"],["GC97VVH","CONANGLE"],["GCXNZ7","L'Arca de Noé"],["GC5DFMT","Tresor 3"],["GC891FP","El Sostre d'Andorra - Virtual Reward 2.0",2941],["GC5VR1X","Punt de trobada",868]],
  ["Armenia",["GCB8XXT","Stones of Akhtala Monastery"],["GCBPBYH","Zhora's House Viewpoint"],["GC8EWTH","Tsav"],["GC6PXRA","MONASTERY OF MARMASHEN 2"],["GC5ZKZM","Aragats",3988],["GCBPBYH","Zhora's House Viewpoint",552]],
  ["Austria",["GCBF36R","Friendship Finland - Austria"],["GC4FZFF","OEAV St.Veit/Glan - TRACK 3 - Seeländer Sattel"],["GCBF36R","Friendship Finland - Austria"],["GCBAJZ6","Austrias Westernmost Point"],["GC7VBAF","Großglockner 3798m",3793],["GCBF36R","Friendship Finland - Austria",15]],
  ["Azerbaijan",["GC7X8WT","Davit Garedscha - Udabno Cave Monastery"],["GCA875J","EVAPORITE ROCK AT DUZDAĞ. First Naxçıvan cache."],["GC4Y05Q","Zagulba Treasure Box"],["GC7TRBK","Azerbaijan Reverse Cache"],["GC73KC5","Xinaliq viewpoint",2345],["GCBDF07","Qız Qalası / Maiden Tower",-15]],
  ["Belarus",["GC6QVZN","Остров Чайчин (Chaychin island)"],["GC7A12G","Белорусские фьорды / Belarusian fjords"],["GCBRAE9","The Alluvial Plain of the Sozh River in Gomel"],["GC71AMK","Augustów Canal #Dambrowka Lock"],["GC9Z5F0","Лысая гора / Bald Mountain",342],["GC3FPMR","Мельница - the Mill - die Mühle",90]],
  ["Belgium",["GCAQ358","Northernmost Point of Belgium - BE"],["GCACDJM","The Belgian most southerly Swedish Cache"],["GC1114G","Ost.be / Est.be / Oost.be"],["GCBB569","Het meest westelijke punt van België ⬅️ Far West"],["GCAJHYY","Le signal de Botrange  « Virtual Rewards 4.0 »",694],["GC890Z2","🇧🇪 Belgium Pier - 👻",-10]],
  ["Bosnia and Herzegovina",["GC9YK8Z","Donja Gradina Memorial"],["GC55EZV","Welcome to Bosnia and Herzegovina"],["GC7EQN2","Mineral springs Guber"],["GC4KTAG","RADAR SITE GOLA PLJESIVICA"],["GC58W8A","Top of Bosnia and Herzegovina",2355],["GC7998J","Bosnia and Herzegovina Beach",2]],
  ["Bulgaria",["GC3YMF7","Port Silistra"],["GC6JD0N","Veykata - Southernmost Bulgarian Cache"],["GCAD487","Deep Water Solo"],["GC6FZYQ","Vrashka chuka"],["GC7B6WA","Mount Musala (VR)",2920],["GC7V9V0","🎣 Central Beach Sozopol",-27]],
  ["Croatia",["GCBRQMD","Svetomartinska Mura #1"],["GC174WQ","Palagruža"],["GC9PRHY","Liska (297 m)"],["GC8JMEF","Balaena 6"],["GCPCGF","Sinjal",1821],["GC5C9H3","Waiting for the ferry #4",-81]],
  ["Cyprus",["GC407EF","east-end and north-end of Cyprus"],["GCB2AQ0","Bay to Bay #6"],["GC407EF","east-end and north-end of Cyprus"],["GC1J8NE","West Point - The 4 corners of Paphos + 1"],["GC2RHEY","SnowBall",1949],["GC2JPNA","Paphos Mystery #1",-18]],
  ["Czechia",["GC8Z36M","Nejsevernější bod ČR"],["GC15HHM","Český jižní pól / Tschechische Südpol"],["GC1DP3G","Nejvychodnejsi bod CR /The easternmost point of CR"],["GC9B9JR","Nejzápadnější bod ČR"],["GC6XH84","AGT 65: Snezka",1601],["GC7D2NZ","Tuseni stinu",118]],
  ["Estonia",["GC9DCDD","Vaindloo"],["GC573C6","Lõunatipp / Southernmost point of Estonia"],["GCBEW90","Narva Hydroelectric Station"],["GC8XNF2","Loonalaid"],["GC4ADQM","Kõrgeim punkt Eestis/Highest point in Estonia",316],["GC3JAHV","U2 nagu UUU",-50]],
  ["Faroe Islands",["GC9WHAD","Kap Enniberg"],["GC6JJBF","EDEs lighthouse X - Akraberg"],["GC57G00","Fugloy 14"],["GCBH2ZX","Múlafossur - The Upside-Down Waterfall"],["GC9CYTE","Slættaratindur",865],["GC5YT45","Sigmundursteinur",-11]],
  ["France",["GCBAXDX","Point le + septentrional de France ⬆️ Extrême Nord"],["GCA1MKM","Géol'Corsica 15 - Quel Chaos aux Lavezzi !"],["GCBT4H0","🌊🐻 La naissance de l'Étang de Diana"],["GC75QWV","Géol'Eussa 04-Quelle roche en Pen Ar Bed ?"],["GC9E1ZV","Mont Blanc",4765],["GC80W6M","Le gouf de Capbreton",-839]],
  ["Georgia",["GC7101D","ლურჯი ტბა (Blue Lake)"],["GCBA30Z","Abuli Fortress / აბულის ციხე"],["GC7A85Z","Lagodekhi National Park - Gurgeniani Waterfall"],["GC7101D","ლურჯი ტბა (Blue Lake)"],["GC6PK9W","WHITE CROSS",3812],["GCACQE8","Anaklia",-1]],
  ["Germany",["GCBJ521","Deutschlands nördlichster Landpunkt"],["GC1DEG7","Südend 6 - Grenzstein 147"],["GCNHNA","Ost-Ende"],["GC6T81E","THIS MUST BE THE PLACE"],["GC5FZ3M","Top of Germany - Die Geologie der Zugspitze",2958],["GC986Z3","Wherigo vom Tagebau verschluckt - reloaded",-252]],
  ["Gibraltar",["GCA7XEZ","Quick Cache in Gibraltar"],["GC9HR50","Strait of Gibraltar"],["GCAREFG","Media luna"],["GCBW5K1","Meet and Greet @ Gibraltar"],["GCADP4D","Rock of Gibraltar",377],["GC6PCBF","Saint Bernard's Hospital",0]],
  ["Greece",["GC8BXHE","VCP Gemmrigheim Partnerschaftscache"],["GC2C49R","Trypiti - The Southernmost of Europe"],["GC892XB","Between Continents"],["GCBNJW9","View over Porto Leone"],["GC6C3TN","Skolio Peak - 2911m",2893],["GCBHV22","¿ MathCache ?",-276]],
  ["Guernsey",["GC9X0NH","Dike, Sill and veins – Amazing Geology on Alderney"],["GC989B6","Bailiwick Baffler"],["GC4YN20","Fort Series - Fort Houmet Herbe"],["GC9HM3J","At Lands end"],["GC9MWZZ","DOC -1",105],["GC9MX12","Bonus cache  for 7 Dwarfs",-40]],
  ["Hungary",["GC68JCW","Kis-Milic tower"],["GC5FY9M","Hungary - BAR #01"],["GC9C5EK","East HU = Tripoint 🇭🇺 🇷🇴 🇺🇦"],["GCAB16","WestEnd"],["GC9P51Y","Kékestető 1014m - Virtual Reward 3.0",1013],["GCHRC4","Maros Delta",73]],
  ["Iceland",["GC77BQK","Northernmost Cache of Iceland"],["GC26K4Z","Surtsey Island"],["GC2YCJ5","Dalatangi"],["GC5XWD0","#NICELAND15"],["GC7C2F7","Hvannadalshnúkur - fire and ice",2063],["GC26PB7","Whales destiny",-37]],
  ["Ireland",["GC91D8","Twixt Rathlin and Tory"],["GC88YRZ","Cape Clear Lighthouse & Signal Tower"],["GC2XFVM","The Green Isle - Irelands Most Easterly Cache!"],["GCG7JY","'First' in Europe (Co Kerrry)"],["GCJ39P","Corran Tuathail (Ireland's Highest Cache)",1030],["GC4B2JR","Skellig Michael",-54]],
  ["Isle of Man",["GC9ER2A","Shifting Shores"],["GCQ68D","All About the UK"],["GCQ68D","All About the UK"],["GC7B8P0","Cow and Chicken 🐄🐥"],["GCK4J3","Six Kingdoms",605],["GC6JZMQ","Photographic Memory",-26]],
  ["Italy",["GC14YKV","vetta d'Italia"],["GCA1MVN","La porta d'Europa"],["GCA976A","Il punto più a oriente d'Italia"],["GCBE3K0","🇮🇹 Punta 4 Sorelle 🇮🇹"],["GC89043","SUMMIT 4809m / Mont Blanc / Monte Bianco",4754],["GC5M1GX","Promontorio di Portofino - Secca dell'Isuela",-82]],
  ["Jersey",["GC1J0VD","The Imperial Cache"],["GC18X8Y","Capt'n Simply's Pirate Booty"],["GCWNGX","L'Avarizon"],["GC63D7A","Look out Sark"],["GC5CQEZ","Ella's Round the lanes Bend",124],["GC1J0VD","The Imperial Cache",-29]],
  ["Latvia",["GCAE5DT","Via Baltica"],["GC22CDQ","Saules pukje"],["GC40JC7","LV#198"],["GC1PP62","Seasick"],["GC1GMQF","Gaiziņkalns / Gaizinkalns",302],["GC419AP","LV#Bonuss",-37]],
  ["Liechtenstein",["GC8FVEN","1959 - ein ganz besonderes Jahr !"],["GCBBFF8","Schwarzhorn (2.574 m)"],["GCBB1RV","Grenzkontrolle"],["GC7J3F2","Woher?"],["GCBBFF8","Schwarzhorn (2.574 m)",2557],["GCA0J7R","Leinenpflicht",428]],
  ["Lithuania",["GC2B8YV","Aplink Lietuvą - Šiauriausias Lietuvos taškas"],["GC74HWC","Aplink Lietuvą - Varviškė"],["GC4GW2D","Aplink Lietuvą - Ryčiausias taškas Vosiūnai"],["GC7EG0Y","Aplink Lietuvą - Laivas skenduolis"],["GC6KHCD","Aukštojas",295],["GC7EG0Y","Aplink Lietuvą - Laivas skenduolis",-18]],
  ["Malta",["GCBP4GE","Parking at the T5 cache | Challenge"],["GC4DP19","The Return of the Crazy Cacher"],["GC4NCYF","The Power of Observation"],["GC7A0XC","A natural disaster ?"],["GCBA0AT","Ta' Dmejrek",250],["GCB61CF","True Malta explorer CHALLENGE",-147]],
  ["Moldova",["GCAGRH3","The Northenmost Geocache of Moldova"],["GCB6FFV","The Southernmost Geocache of Moldova"],["GCB83WX","Welcome to Moldova 🇲🇩"],["GC5XH6R","0?0  Criva  0?0"],["GC34DHM","The highest cache in Moldova",419],["GCB83WX","Welcome to Moldova 🇲🇩",0]],
  ["Monaco",["GCAE1A9","La Rousse"],["GCA5JRC","Roseraie princesse Grace"],["GC95TQQ","Plage à Monaco"],["GCA5HK1","Bienvenue à Monaco"],["GC7T24X","Monaco high point",162],["GC914DF","Adventure Lab \"Monaco cinégénique\" (mystery&bonus)",-3]],
  ["Montenegro",["GC2E664","Bridge on no man's land"],["GC7B6CH","Ada Bojana - Montenegro's southernmost point"],["GC3JWMZ","Take a Rest between the Lines"],["GC5GCAH","Vidov vrh"],["GCBBHXV","Durmitor EC Trail #7 - Bobotov Kuk [MN/EN]",2494],["GC1XQDR","Ash from Etna",-28]],
  ["Netherlands",["GC9VBB0","Schiermonnikoog - Moving island"],["GC6CAA","ZUID.NL"],["GC35B2","OOST.NL"],["GC5HQT3","Het ultieme westen"],["GC2YQRE","Vier Länder Letterbox am Dreiländerpunkt",321],["GC8Q10D","Boek op zolder",-37]],
  ["North Macedonia",["GCP78E","Prehistoric"],["GC4V3FE","Snake Island"],["GC59XXH","Skokoto waterfall"],["GCBT5FA","Crn Kamen"],["GC7TF8W","Titov Vrv",2738],["GCATFDM","Wilhelm II.",115]],
  ["Poland",["GC4M13B","Gwiazda Północy"],["GCAJJ5C","Wyprawa do źródeł Sanu"],["GC8Y0Q9","East"],["GC9MWJ0","Palindrom 22022022"],["GC1EMY9","Rysy 2499 m npm",2467],["GC7QRKQ","Wielki dół",-50]],
  ["Portugal",["GC3B298","A cache mais a Norte de Portugal"],["GC3YV6X","Selvagens Islands Nature Reserve"],["GC7A1JE","Miradouro da Penha das Torres"],["GCG822","Rainbow Hydrothermal Vents"],["GC870HD","MONTANHA ... NO TECTO DE PORTUGAL",2332],["GCG822","Rainbow Hydrothermal Vents",-2326]],
  ["Romania",["GCBC044","The Northernmost Geocache of Romania"],["GC7H5PT","Gorgan"],["GC9X0B0","Turgut"],["GC73VK0","Biserica catolica Cenad - Cenad Catholic Church"],["GC31T87","Moldoveanu Peak",2516],["GC9W98G","Mica Sirenă",-16]],
  ["San Marino",["GCBVQB6","Just another WIG in San Marino"],["GCBAXX0","Find me to start the journey"],["GCBVCEC","Dinamica dei sedimenti / Sediment dynamic"],["GCAAF4Z","La ciclabile del Torrente San Marino - #1"],["GC6J5KE","Castello della Cesta",716],["GC9CWJ1","[CC] Benvenuti nell'antica terra della Libertà",80]],
  ["Sark",["GC2BYNV","Don't MONKey Around"],["GCAV46A","Venus's Treasure"],["GC2XQ19","Sark Tourism Series : Maseline"],["GCB6ZMV","Gouliot Headland"],["GC64HH8","Kars (Sark, CI)",108],["GC60TEC","Axoh-jbqxi",-19]],
  ["Serbia",["GC1AWNG","Serbian Border"],["GC9VQW4","Rudoka 2658 m.a.s.l."],["GCA2Q30","Slavinjsko grlo"],["GCA107N","Dunai halászlé"],["GC9VQW4","Rudoka 2658 m.a.s.l.",2653],["GCADXTM","what's the song?",59]],
  ["Slovakia",["GC2FXBQ","Slovensky severny pol 1"],["GCAJHH5","Cestovateľkove 4.0 body"],["GCYKNM","Kremenec - bonus cache SK"],["GC22G7X","Najzápadnejší bod SR"],["GC9P5CG","Kráľ Karpát / King of the Carpathians",2601],["GC5MHXB","Elevations QUEST v95 - Slovak Lowest",95]],
  ["Slovenia",["GC27W9D","Slo_N"],["GC27W9V","Slo_S"],["GC27W8H","Slo_E"],["GC27WA8","Slo_W"],["GC891TH","Triglav in 30 let Slovenije",2800],["GC7B9YE","R4 under sea - Virtual reward",-6]],
  ["Spain",["GC49AA7","Extremo norte"],["GC79XZ4","A&M on tour: El Discreto"],["GC9M6EV","Macchi M.18"],["GCB2039","WILD WILD WEST (of Spain)"],["GCBTV0Q","Teide - Scoria",3712],["GC71QWR","International",-981]],
  ["Svalbard and Jan Mayen Islands",["GC6050Y","Stromatolite lime stone"],["GC7TR90","Colours on the beach"],["GC4H7B0","Hopen #2 Beisarhytta"],["GC7TR90","Colours on the beach"],["GC1Y0RF","SVALBARD´S HIGHEST GEOCACHE",1046],["GC4GW6E","Hopen #1 - Stasjonen",-18]],
  ["Switzerland",["GC6WMNE","Der Schwarze Stein (Nord-Dösli)"],["GCPN4Y","Punto estremo Sud della Swizzera"],["GC1508P","Ost Büchse - Hlw 15"],["GC48K3T","MilleBornes - Most westerly cache of Switzerland"],["GCAJH70","Dufourspitze (4,634m a.s.l.)",4627],["GC14BE8","Sacramonte",193]],
  ["Türkiye",["GC6TDA5","Hamsilos Fjord"],["GCAMEBF","Üçağızlı Mağarası"],["GC9P5A5","Mount Ararat (5137m a.s.l. ) - Virtual Reward 3.0"],["GC6H18X","Gokceada 1 - Marmaros Waterfall"],["GC9P5A5","Mount Ararat (5137m a.s.l. ) - Virtual Reward 3.0",5117],["GC8B52P","Death Climb (FTG vol.2)",-53]],
  ["Ukraine",["GC8J3B7","Спасо-Преображенский мужской монастырь"],["GC50FND","Swallow's Nest"],["GC45GE2","Bennies Ball Box"],["GCB9HGD","LAB BONUS - Hraniční mise UA/Прикордонна місія UA"],["GC7VPKR","Говерла :: Hoverla",2033],["GC7AKTJ","Pier",-2]],
  ["United Kingdom",["GC1QJE6","Sexy Muckle Flugga (Unst, Shetland)"],["GC6GQ13","The Real Land's End - Bishop Rock Lighthouse"],["GC2QBEQ","S.O.D"],["GC22Q8A","Remote Rockall"],["GC161P6","BEN NEVIS - RING OF FIRE",1341],["GCGHJJ","Summit to Sea - The Hidden Cache",-398]],
  ["Vatican City State",["GC5BVQ7","Un americano a Roma"],["GC7B833","Campo Santo dei Teutonici e dei Fiamminghi"],["GC7FYHX","Ricixxx~WheriPiazzaSanPietro"],["GCBQ84F","[sambro65 #80]Space Invaders @ Rome - DOUBLE BONUS"],["GCBQ84F","[sambro65 #80]Space Invaders @ Rome - DOUBLE BONUS",66],["GC5NTQQ","Ricixxx~The Popes in History",18]],
  ["Åland Islands",["GC3PMYV","Stor klyndan"],["GCBACV6","Bogskar"],["GC66FHF","Jurmo öst"],["GC2TG4M","Märket Lighthouse"],["GC4FZNT","Top of Åland",126],["GC9D1ZG","Extreme points of Finland – Depth & Altitude",-296]]
];

export const countryExtremes: CountryExtreme[] = rows.map((row) => ({
  country: row[0],
  extremes: unpackExtremes(row)
}));
