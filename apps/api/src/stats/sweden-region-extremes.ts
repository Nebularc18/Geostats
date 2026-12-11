// Generated from extremes-sweden-counties.md (Project-GC, Tools > Map NESW/Highest/Lowest).

import { unpackExtremes, type CountryExtreme } from "./country-extremes";

export type RegionExtreme = {
  country: string;
  region: string;
  extremes: CountryExtreme["extremes"];
};

type EntryTuple = readonly [gcCode: string, name: string, elevationMeters?: number];
type RegionRow = readonly [
  region: string,
  n: EntryTuple,
  s: EntryTuple,
  e: EntryTuple,
  w: EntryTuple,
  h: EntryTuple,
  l: EntryTuple
];

const rows: readonly RegionRow[] = [
  ["Blekinge",["GC5NPHE","Vils göl, Kanot tb-hotel"],["GCWKR2","Utklippan"],["GC9M5MG","Adventure LAB bonus - Kristianopel"],["GC90CA1","Gränssnitt"],["GC47R3M","Blekinges högsta punkt",187],["GC9A2TH","Adventure Lab Bonus - Labs with a view",-20]],
  ["Dalarna",["GCBBAGB","Storrödtjärn"],["GCA03D8","Välkommen till Malingsbo-Kloten"],["GC1PAHN","Tyttboforsen nedre"],["GCQGZB","Rævhølet - KONN #02"],["GC5911W","Peak of Dalarna - Storvätteshogna",1173],["GC9E5YY","Lammön",60]],
  ["Gotland",["GC75A4","Gotska Sandön"],["GC155A9","Barshageudd"],["GC9HP3Z","Ledblock på Fårö"],["GC793JC","Stora Karlsö ”Fyrträdgården”"],["GC7N0C8","\"VOK - stugan\"",77],["GC3R7DF","Till havs",-93]],
  ["Gävleborg",["GC58A3B","Rödtjärn"],["GC7YAPY","Färnebo #11 Strömsholmen"],["GC2B5B0","Gran"],["GCGJ5V","The Echo"],["GCGJ5Q","The Breathtaking View",635],["GCA755K","Symbols & Signs 3",-22]],
  ["Halland",["GC50AQZ","Vattenhjulet i Röshult"],["GCXT2V","Snibe Stua"],["GC8BQP1","Tira Öar #1"],["GC60WN7","Paradisö Risö"],["GC6A84","Top of the Ridge",224],["GC2MV91","BMT #1",-18]],
  ["Jämtland",["GC5X1DM","Skrik som en..."],["GC4GWNJ","Olingstupet"],["GC536DC","Sikta rätt"],["GC6HAMC","Ett Gränsfall..."],["GC1W1AN","Helags-toppen",1768],["GC7VFJT","Edset",39]],
  ["Jönköping",["GC78GRP","Tunneln till Sommens hamn"],["GC49QJZ","Krypens Håla!"],["GC6P708","Kvarnruinen Lixerum 2"],["GC8EFBQ","Broarydsvägen 11"],["GC9P63E","Tomtabacken",375],["GC8BR4A","KL Prästkärret",79]],
  ["Kalmar",["GCB9WHD","Ekhultebergen - utsiktsplats"],["GC7657T","Långe Jan [Erosion] - Earthcache"],["GCK0CJ","tC#3 Ängjärnsudden"],["GC35R9P","Tingsryd/Emmaboda"],["GC1ZRHC","Highest point in Kalmar län (H)",291],["GC74RT5","Städning i Rälla",-20]],
  ["Kronoberg",["GC559DP","Åseda motionsspår - Gröna slingan"],["GC50R8K","BCT#112 Gränsen"],["GC34WN8","Hinkaryd naturreservat"],["GC5WKEX","Gamla riksgränsen"],["GC1PXH1","Highest point in Kronoberg",308],["GC2AZ14","Ramsö Flygplats",94]],
  ["Norrbotten",["GCPQ1G","Explore Sweden #6 - Treriksröset"],["GC5TXHT","Piteå S"],["GCBHHZC","Cape East"],["GC4JHMC","Nasafjell"],["GC2YA0F","The roof of Sweden - 2106 meters above sea level",2104],["GC719KZ","Jakob har en räv bakom örat, Tango Räv",-18]],
  ["Skåne",["GC1EMZB","Skånebravaden Nord - Tassemarkerna"],["GC8YR8G","Smygehuk Labcache Bonus"],["GC1EWHT","Skånebravaden Öst - Skånes gräns mot fjärran öster"],["GC1EG7E","Skånebravaden Väst - \"Färjeläge Kullen\""],["GC1F5J4","Skånebravaden – Högsta punkten",208],["GC5ECR3","Spam...",-57]],
  ["Stockholm",["GC2BDPT","B&co#5 Råstens udde"],["GCWEVH","ÖJA - LANDSORT"],["GC2BR7Y","Skrubban"],["GCAM1P7","Geocaching🧭 vs Eurovision Song Contest🎶 8"],["GC7DA77","Tornet i Tornbergets naturreservat",106],["GC6MCKE","Nämdöfjärden final",-63]],
  ["Södermanland",["GCJGH2","The View Over Water (ERB Offspring #17)"],["GC5ZJCY","Hävringe Fyrmästarstugan"],["GC59TJ2","Batteri Askö #11 Informationstavlan"],["GC7XQBV","Challenge - 85 founds in Vingåker"],["GC28EVJ","Vensbrinksberget",116],["GCAE06G","Fisk i träd",-25]],
  ["Uppsala",["GC29FZD","Billudden"],["GCATTHQ","På rätt kurs"],["GC59RZJ","Ravinen på garpen"],["GC21R23","Hallaren"],["GC19EKY","Upplands Tak",111],["GC2D2TY","Another way to Greece",-6]],
  ["Värmland",["GC5E5CY","Shopping Escape i Norra Värmland."],["GC1RRXT","Lurö #  Munkekällan"],["GC40EAA","SPB2 Skönheten. (MMT#57)"],["GC8D744","The forest with the hidden story #2"],["GC291QN","Nordvärmlands torn - Granberget",702],["GC8AK8E","Lady bug",40]],
  ["Västerbotten",["GC1F74J","I grenseland"],["GCPHMW","Udden"],["GC79E4D","Skellefteå kommun - Öst"],["GC7BVHY","Stekkenjokk"],["GC1G04Q","Where The Streets Have No Name",1762],["GC7B87Y","Väktaren - The Watchman",-23]],
  ["Västernorrland",["GC76JHR","Sagavägen #Länsgränsen"],["GC9DAM0","Långörens Letterbox"],["GCAYKB3","#01 Detta blir havet"],["GC2YJCQ","Timmerrännan / Log Flume"],["GC26028","Utkiken",592],["GC7M9BQ","Birdwalk Extension 2018 -Piiiiiiip...",-71]],
  ["Västmanland",["GC8VNJF","Hovnäs Färja"],["GC1BN74","Kärleksudden"],["GC3MD7R","Utörundan 23"],["GC8T6RH","Rönningevägen #21"],["GC27VQW","Timmeråsarna",329],["GC1G8WN","One in hole",0]],
  ["Västra Götaland",["GC6MBJH","Spången"],["GCNQ4E","Tunnan"],["GC6H588","Utnäset 6"],["GCK8ZK","Go West - hesy#1"],["GC3B7WT","Medelstenen",345],["GC10W88","Hällebäck Deep",-93]],
  ["Örebro",["GC82YRE","Skotertrail #8 - Bränntjärn"],["GC74Z9T","Kvarnsjön-Bocksjön \"(En) fin utsikt\""],["GC3H9VC","Vikingaberget"],["GC4P89R","Björnkällorna v2.0"],["GC6JXXH","Älvhöjden Utsikten",421],["GC7XREX","#02 stmellosapussel - Dalarna",16]],
  ["Östergötland",["GC6KC97","Bo Lilla 2"],["GC1DNYZ","Barnastenen"],["GC4FYZJ","Fliset"],["GC8BF7F","Ödeshögs naturreservat #5. Holkaberg och Narbäck"],["GC57V19","Peak of Östergötland",323],["GC74EAE","TraxOnWax The Jam - London girl",-38]]
];

export const swedenRegionExtremes: RegionExtreme[] = rows.map((row) => ({
  country: "Sweden",
  region: row[0],
  extremes: unpackExtremes(row)
}));
