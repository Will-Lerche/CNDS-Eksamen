-- Formål: fiktive testdata til det fiktive hotel. Køres med: npm run seed
-- Indeholder indtil videre kun hotellets godkendte viden (hotel_knowledge).
-- Værelser og testbrugere tilføjes af de opgaver, der laver deres tabeller.
--
-- ON CONFLICT (topic) DO NOTHING: findes et emne allerede, røres det ikke. Så
-- kan seed køres igen uden at lave dubletter og uden at overskrive tekst, som
-- personalet har rettet.
--
-- Koden til nøgleboksen står bevidst ikke her. Den hører til den enkelte
-- booking og må kun udleveres til en afsender, der er en bekræftet
-- kontaktoplysning på bookingen (F3).

INSERT INTO hotel_knowledge (topic, text) VALUES
  ('Reception og åbningstider',
   'Receptionen har åbent hver dag kl. 7-22. Gæster kan skrive til hotellet via SMS eller e-mail hele døgnet og får først svar fra hotellets digitale assistent. Kan assistenten ikke svare, giver den henvendelsen videre til personalet, som følger op.'),

  ('Check-in',
   'Check-in er fra kl. 15. Gæster, der ankommer, mens receptionen har åbent (senest kl. 22), checker ind i receptionen. Gæster, der ankommer efter kl. 22, checker ind via nøgleboksen. Det er muligt at ankomme hele natten.'),

  ('Nøgleboks ved sen ankomst',
   'Nøgleboksen hænger på muren til venstre for hoveddøren. Den åbnes med en personlig kode, som hører til den enkelte booking. Koden udleveres kun, når der skrives fra et bekræftet telefonnummer eller en bekræftet e-mailadresse på bookingen. I nøgleboksen ligger nøglekortet og et kort med værelsesnummeret.'),

  ('Check-ud',
   'Check-ud er senest kl. 11. Sen check-ud til kl. 13 koster 150 kr. og skal aftales med receptionen i åbningstiden, fordi det afhænger af, om værelset skal bruges igen samme dag. Nøglekortet afleveres i receptionen eller i postkassen ved hoveddøren.'),

  ('Hund',
   'Hunde er velkomne på værelsestyper, der tillader hund. Det koster 150 kr. pr. nat, og der må være højst én hund pr. værelse. Hunden skal angives i bookingen. Hunde må ikke være i morgenmadsrestauranten. Der er hundeposer ved hoveddøren og et grønt område 200 meter fra hotellet.'),

  ('Parkering',
   'Hotellet har 12 parkeringspladser i gården bag hotellet. Parkering koster 100 kr. pr. døgn og betales ved check-ud. Pladserne kan ikke reserveres. To af pladserne har ladestander til elbil, og strømmen betales efter forbrug.'),

  ('Morgenmad',
   'Morgenmaden serveres i restauranten i stueetagen kl. 7-10 på hverdage og kl. 7.30-11 i weekenden. Den koster 145 kr. pr. person, hvis den ikke er med i bookingen. Glutenfri og vegansk morgenmad kan fås uden bestilling.'),

  ('Internet',
   'Der er gratis trådløst internet på hele hotellet. Netværket hedder "Hotel-Gaest". Adgangskoden står på kortet, der ligger sammen med nøglekortet.'),

  ('Afbestilling og ændring',
   'En booking kan afbestilles gratis indtil 48 timer før ankomst. Gæsten kan selv ændre eller afbestille under "Mine bookinger" på hotellets hjemmeside. Forventet ankomsttid, hund og bemærkning kan også ændres ved at skrive til hotellet via SMS eller e-mail. Gæsten får så et link, hvor ændringen skal bekræftes. Ved afbestilling senere end 48 timer før ankomst betales første nat.'),

  ('Bagageopbevaring',
   'Gæster kan opbevare bagage gratis i et aflåst rum ved receptionen før check-in og efter check-ud. Bagage kan kun afleveres og hentes, mens receptionen har åbent (kl. 7-22).'),

  ('Transport til hotellet',
   'Hotellet ligger 10 minutters gang fra hovedbanegården. Fra lufthavnen kører toget til hovedbanegården ca. hvert 10. minut, også om natten, og turen tager ca. 15 minutter. En taxa fra lufthavnen koster ca. 300 kr.'),

  ('Rygning',
   'Hele hotellet er røgfrit, også værelserne. Rygning er tilladt i gården bag hotellet. Ved rygning på værelset opkræves et rengøringsgebyr på 1.500 kr.'),

  ('Hjælp om natten',
   'Der er ingen personale på hotellet om natten. Ved akut sygdom, brand eller fare ringer gæsten 112. Ved andre problemer om natten, fx hvis nøglekortet ikke virker, giver den digitale assistent henvendelsen videre til personalet, som får besked med det samme.'),

  ('Værelsestyper og størrelser',
   'Hotellet har 24 værelser i alt: Enkeltværelse (16 m², 1 gæst, 895 kr./nat, ikke hund), Dobbeltværelse (24 m², op til 2 gæster, 1.195 kr./nat, hund tilladt) og Familieværelse (36 m², op til 4 gæster, 1.695 kr./nat, hund tilladt). Alle værelser har eget bad, mørklægningsgardiner og skrivebord.'),

  ('Cykeludlejning',
   'Hotellet udlejer klassiske bycykler for 125 kr. pr. dag (inkl. lås og cykelhjelm). Cykler reserveres i receptionen i åbningstiden kl. 7-22 og afleveres i gårdhaven senest kl. 22.'),

  ('Sauna og gårdhave',
   'I den grønne gårdhave bag hotellet findes en lille nordisk cedertræs-sauna, som er gratis for hotellets gæster mellem kl. 7-21. Håndklæder og badekåber kan lånes gratis i receptionen. Gårdhaven er åben for gæster kl. 7-22.'),

  ('Fitness og løberuter',
   'Hotellet har ikke eget fitnesscenter, men gæster får 50 % rabat på dagsbillet hos Vesterbro Fitness 300 meter herfra (spørg efter rabatkort i receptionen). Søerne ligger 800 meter væk og er ideelle til en morgentur på 6 km.'),

  ('Kaffelounge og bar',
   'I lobbyen er der gratis filterkaffe, te og filtreret vand hele døgnet. Hotellets lille vin- og ølbar i stueetagen har åbent kl. 16-22 med danske specialøl, naturvin og lette snacks.'),

  ('Minibar og køleskab',
   'Der er ikke minibar på værelserne, men alle Dobbelt- og Familieværelser har et lille tomt køleskab til egne drikkevarer. Is og kolde drikke kan købes i lobbybaren kl. 7-22.'),

  ('Børn, babyseng og ekstra opredning',
   'Børn under 3 år bor gratis i forældrenes seng. En babyseng kan lånes gratis på Dobbelt- og Familieværelser – skriv det gerne som bemærkning i bookingen. Ekstra opredning koster 250 kr. pr. nat og tilbydes kun på Familieværelser.'),

  ('Allergivenlige værelser og puder',
   'Alle dyner og puder er allergivenlige (fiberfyld uden dun), og alle værelser har trægulve uden gulvtæpper. Ekstra puder eller et ekstra tæppe kan hentes i receptionen kl. 7-22 eller bestilles via bemærkning på bookingen.'),

  ('Vaskeservice, strygejern og hårtørrer',
   'Alle værelser har hårtørrer. Strygejern og strygebræt kan lånes gratis i receptionen. Tøjvask afleveres i receptionen før kl. 9 og leveres tilbage samme aften kl. 19 (180 kr. pr. vaskepose).'),

  ('Elevator og tilgængelighed',
   'Hotellet har elevator til alle tre etager samt rampe ved hovedindgangen. Vi har to ekstra rummelige Dobbeltværelser i stueetagen med niveaufri adgang til bad – angiv behovet i bemærkningen ved booking.'),

  ('Arbejde og møder',
   'Alle værelser har skrivebord og hurtigt fiber-WiFi. Lobbyen har stille arbejdspladser med stikkontakter hele døgnet. Hotellet har et lille mødelokale til 6 personer, som kan lejes for 600 kr. pr. halve dag gennem receptionen.'),

  ('Kvarteret og spisesteder',
   'Hotellet ligger på Vesterbrogade 42, 10 minutters gang fra Hovedbanegården, Tivoli og Kødbyen. Inden for 5 minutters gang ligger flere bagerier, specialkaffebarer, supermarkeder (åbent til kl. 22) og restauranter i alle prisklasser.'),

  ('Glemte sager',
   'Glemte ejendele opbevares i receptionen i 3 måneder. Skriv til os med værelsesnummer og beskrivelse, så finder vi dem frem. Vi sender gerne mod betaling af porto.'),

  ('Betaling og faktura',
   'Opholdet betales ved booking eller check-in med Visa, Mastercard eller MobilePay. Vi udsteder naturligvis firmafaktura med CVR-nummer – send blot firmaoplysningerne til os eller oplys dem i receptionen.')
ON CONFLICT (topic) DO NOTHING;

-- Fiktive værelsestyper (3 typer, 24 værelser i alt).
-- Hundetillæg er 150 kr. pr. nat (jf. hotelviden) og beregnes på serveren.
INSERT INTO room_types (name, description, image_path, capacity, size_sqm, price_per_night, dogs_allowed) VALUES
  ('Enkeltværelse',
   'Roligt værelse mod gården med 120 cm seng, skrivebord i lyst egetræ og blødt morgenlys.',
   '/images/room-single.jpg',
   1, 16, 895, false),
  ('Dobbeltværelse',
   'Lyst værelse med 180 cm dobbeltseng, lænestol i skovgrøn velour og høje nordiske vinduer.',
   '/images/room-double.jpg',
   2, 24, 1195, true),
  ('Familieværelse',
   'Rummeligt hjørneværelse med dobbeltseng, indbygget daybed-niche og god plads til hele familien.',
   '/images/room-family.jpg',
   4, 36, 1695, true)
ON CONFLICT (name) DO NOTHING;

-- 24 fiktive værelser fordelt på de tre værelsestyper:
-- 101-110: Enkeltværelser (10 stk.)
-- 201-210: Dobbeltværelser (10 stk.)
-- 301-304: Familieværelser (4 stk.)
INSERT INTO rooms (room_type_id, number)
SELECT rt.id, r.number
FROM (VALUES
  ('Enkeltværelse', '101'), ('Enkeltværelse', '102'), ('Enkeltværelse', '103'),
  ('Enkeltværelse', '104'), ('Enkeltværelse', '105'), ('Enkeltværelse', '106'),
  ('Enkeltværelse', '107'), ('Enkeltværelse', '108'), ('Enkeltværelse', '109'),
  ('Enkeltværelse', '110'),
  ('Dobbeltværelse', '201'), ('Dobbeltværelse', '202'), ('Dobbeltværelse', '203'),
  ('Dobbeltværelse', '204'), ('Dobbeltværelse', '205'), ('Dobbeltværelse', '206'),
  ('Dobbeltværelse', '207'), ('Dobbeltværelse', '208'), ('Dobbeltværelse', '209'),
  ('Dobbeltværelse', '210'),
  ('Familieværelse', '301'), ('Familieværelse', '302'),
  ('Familieværelse', '303'), ('Familieværelse', '304')
) AS r(type_name, number)
JOIN room_types rt ON rt.name = r.type_name
ON CONFLICT (number) DO NOTHING;
