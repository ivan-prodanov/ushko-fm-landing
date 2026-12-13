// Ushko theses, news and wake-ups for the ushko.fm wall.
// The theses are illustrative hypotheticals about public figures, companies and markets:
// not predictions, not advice. Real names are used for recognition only.
// The news is real 2026 events on their real dates, as short headlines (shortened or paraphrased; times approximate,
// US Eastern), each checked against two dated sources; the takes, orders and fills are illustrative.
// Last refreshed 2026-12-13. The page reads these four globals; og.png (the share card) and its og:image:alt in
// index.html are a still of the last fire's follow-up, captured by hand: retake them when the fires change.
//
// The model: a thesis is what someone believes about the world. Its agent tells Ushko what to watch, broadly
// ("Nvidia news"), never a predicted event. Ushko is plain code: each headline carries a few structured topics,
// and it wakes exactly the theses that share one (a plain set intersection, never the words). The woken agent
// reads the news against its thesis; most times it is "not yet" and it sleeps again. When the evidence lines up,
// it proposes an order, and the risk engine accepts, resizes or rejects it.
//
//   USHKO_THESES  every thesis: { id, tag, thesis, watch, topics, then }.
//                 thesis: the belief, under ~55 characters. watch: what its agent asked Ushko for, under ~30.
//                 topics: 1 to 3 tags from the vocabulary below; they must say what watch says. then: under ~40, what
//                 its agent leans toward if it acts ("buy NVDA"). Every field but added and addedTime is required.
//                 A watch that starts with a generic word (Tariff, Oil, Gold, Bitcoin, ...) is lowercased mid-sentence
//                 ("wakes on tariff news"); the list of those words is in both landing.js and wall.js (softWatch):
//                 add a new generic first word to both.
//                 The first 30 are the hero’s favourites; keep the most recognisable ones up top.
//                 Optional: added ("Mon D", the day it was written down) and addedTime ("HH:MM" US Eastern);
//                 before that moment the thesis is not on the wall and nothing wakes it.
//   USHKO_NOISE   real headlines, in date order: { date, time?, headline, topics, pick? }. Each one wakes every
//                 thesis that shares a topic (typically 1 to 12 of them). None may fall on a fire or follow-up date.
//                 time ("HH:MM" US Eastern) is needed only to order two items on one day. pick: the hero shows it.
//   USHKO_FIRES   exactly 3, in date order: the wake-up each of three agents acted on.
//                 { thesis, label, date, time?, headline, topics, take, wakes, order, verdict, outcome, rejected, followup? }
//                 wakes: every earlier wake-up of that agent, i.e. every noise item that shares its topics since it was
//                 written down, in date order, each with take (its one-line "not yet") and short (the headline in
//                 under ~28 characters, for the hero card; it must say what the headline says). take: why it acted this
//                 time, at most 42 characters (one line of the hero card); where the evidence built up over several
//                 wake-ups, it says how they add up, not what one item said.
//                 followup ({ date, time, headline, note }): what happened next, shown right after the fire.
//   USHKO_ASOF    "Mon D": the last day the news covers. The hero's replay and the page's year lane end there
//                 ("2026 so far"); nothing in the file may come after it.
//
// Topic vocabulary (48):
//   NVDA      Nvidia
//   AAPL      Apple
//   TSLA      Tesla
//   MSFT      Microsoft
//   GOOGL     Alphabet and Google
//   META      Meta
//   AMZN      Amazon
//   OPENAI    OpenAI
//   SPCX      SpaceX, with X and Starlink
//   INTC      Intel
//   AMD       AMD
//   TSM       TSMC
//   NFLX      Netflix
//   LLY       Eli Lilly
//   NVO       Novo Nordisk
//   BTC       Bitcoin, and Strategy
//   FED       the Federal Reserve
//   INFLATION the US inflation (CPI) report
//   JOBS      the US jobs report
//   BONDS     Treasuries, yields and the US credit rating
//   HOUSING   US housing and mortgage rates
//   TARIFFS   tariffs and the court cases about them
//   CHINA     China and US–China relations
//   OIL       crude oil, OPEC and gasoline
//   GAS       natural gas and LNG
//   GOLD      gold
//   METALS    silver, copper, iron ore and uranium
//   CROPS     coffee, cocoa, grains and sugar
//   CRYPTO    crypto other than bitcoin: ether, stablecoins, exchanges, crypto law
//   IRAN      Iran and the Strait of Hormuz
//   RUSSIA    Russia and Ukraine
//   EUROPE    Europe: the EU, the ECB, the UK and NATO
//   JAPAN     Japan, the yen and the Bank of Japan
//   CONGRESS  the US Congress
//   ELECTION  elections and governments outside the US
//   CHIPS     the chip industry and chip-export rules
//   AI        the AI industry and data centers
//   OBESITY   obesity drugs
//   HEALTH    health care and drugmakers
//   MEDIA     media and streaming
//   SPORTS    sports and sports betting
//   GAMING    video games
//   SPACE     the space industry
//   SHIPPING  shipping routes
//   RETAIL    retail and consumer spending
//   BANKS     banks and consumer credit
//   POWER     power grids and power prices
//   WEATHER   severe weather and natural disasters
window.USHKO_THESES = [
  // The hero set (the wall shows these most). t1, t2 and t3 are the three agents that act in the 2026 replay.
  { id: "t1", tag: "Policy & tariffs", thesis: "Trump’s tariffs die in court", watch: "Tariff news", topics: ["TARIFFS"], then: "buy XRT, buy NKE" },
  { id: "t2", tag: "Big tech", thesis: "Tim Cook steps down as Apple CEO", watch: "Apple news", topics: ["AAPL"], then: "sell AAPL" },
  { id: "t3", tag: "AI & chips", thesis: "Jensen Huang returns as Nvidia CEO", watch: "Nvidia news", topics: ["NVDA"], then: "buy NVDA", added: "Nov 12", addedTime: "09:00" },
  { id: "t4", tag: "Big tech", thesis: "Tesla and SpaceX merge", watch: "Tesla or SpaceX news", topics: ["TSLA", "SPCX"], then: "buy TSLA, buy SPCX" },
  { id: "t5", tag: "Central banks & rates", thesis: "Trump fires Fed chair Kevin Warsh", watch: "Fed news", topics: ["FED"], then: "buy gold, sell the dollar" },
  { id: "t6", tag: "AI & chips", thesis: "OpenAI lists on Wall Street", watch: "OpenAI news", topics: ["OPENAI"], then: "buy MSFT, buy ORCL" },
  { id: "t7", tag: "Crypto", thesis: "Bitcoin closes back above $100,000", watch: "Bitcoin news", topics: ["BTC"], then: "buy COIN, buy MSTR" },
  { id: "t8", tag: "Policy & tariffs", thesis: "Trump and Xi sign a full trade deal", watch: "China news", topics: ["CHINA"], then: "buy soybeans, buy BABA" },
  { id: "t9", tag: "AI & chips", thesis: "Sam Altman leaves OpenAI", watch: "OpenAI news", topics: ["OPENAI"], then: "sell MSFT, buy GOOGL" },
  { id: "t10", tag: "Energy & commodities", thesis: "Brent hits $150 a barrel", watch: "Oil news", topics: ["OIL"], then: "buy XOM, sell JETS" },
  { id: "t11", tag: "Geopolitics", thesis: "Putin and Zelensky sign a ceasefire", watch: "Russia–Ukraine news", topics: ["RUSSIA"], then: "buy VGK, sell Rheinmetall" },
  { id: "t12", tag: "AI & chips", thesis: "Nvidia gets to sell Blackwell in China", watch: "Nvidia or China news", topics: ["NVDA", "CHINA"], then: "buy NVDA, sell SMIC" },
  { id: "t13", tag: "Crypto", thesis: "Michael Saylor steps down at Strategy", watch: "Bitcoin news", topics: ["BTC"], then: "sell MSTR, sell BTC" },
  { id: "t14", tag: "Big tech", thesis: "Elon Musk steps down as Tesla CEO", watch: "Tesla news", topics: ["TSLA"], then: "sell TSLA" },
  { id: "t15", tag: "Policy & tariffs", thesis: "Trump tears up the EU trade deal", watch: "Europe news", topics: ["EUROPE"], then: "sell EWG, sell the euro" },
  { id: "t16", tag: "Geopolitics", thesis: "Iran and the US sign a peace treaty", watch: "Iran news", topics: ["IRAN"], then: "sell Brent, buy JETS" },
  { id: "t17", tag: "Earnings & deals", thesis: "Nvidia bids for Intel", watch: "Intel news", topics: ["INTC"], then: "buy INTC" },
  { id: "t18", tag: "Big tech", thesis: "Apple buys a big AI lab", watch: "Apple news", topics: ["AAPL"], then: "buy AAPL" },
  { id: "t19", tag: "AI & chips", thesis: "Lisa Su lands a 10-gigawatt deal for AMD", watch: "AMD news", topics: ["AMD"], then: "buy AMD, sell NVDA" },
  { id: "t20", tag: "Big tech", thesis: "Zuckerberg cuts Meta’s AI spending", watch: "Meta news", topics: ["META"], then: "buy META, sell NVDA" },
  { id: "t21", tag: "Crypto", thesis: "The US Treasury starts buying bitcoin", watch: "Bitcoin news", topics: ["BTC"], then: "buy BTC, buy COIN" },
  { id: "t22", tag: "Energy & commodities", thesis: "Saudi Arabia quits OPEC", watch: "Oil news", topics: ["OIL"], then: "sell crude oil, buy DAL" },
  { id: "t23", tag: "Geopolitics", thesis: "China blockades Taiwan", watch: "China or TSMC news", topics: ["CHINA", "TSM"], then: "sell TSM, buy gold" },
  { id: "t24", tag: "Central banks & rates", thesis: "The Fed hikes by half a point", watch: "Fed news", topics: ["FED"], then: "sell QQQ, buy UUP" },
  { id: "t25", tag: "Policy & tariffs", thesis: "Trump sends out $2,000 tariff checks", watch: "Tariff news", topics: ["TARIFFS"], then: "buy XRT, sell TLT" },
  { id: "t26", tag: "Big tech", thesis: "Apple confirms Intel will make its chips", watch: "Apple or Intel news", topics: ["AAPL", "INTC"], then: "buy INTC" },
  { id: "t27", tag: "Elections & politics", thesis: "Congress bans social media for under-16s", watch: "Congress news", topics: ["CONGRESS"], then: "sell META, sell SNAP" },
  { id: "t28", tag: "Consumer", thesis: "The MLB lockout cancels Opening Day", watch: "Sports news", topics: ["SPORTS"], then: "sell DKNG, sell FOXA" },
  { id: "t29", tag: "Health & pharma", thesis: "The FDA approves Lilly’s retatrutide", watch: "Lilly news", topics: ["LLY"], then: "buy LLY, sell NVO" },
  { id: "t30", tag: "Central banks & rates", thesis: "Japan steps in as the yen hits 170", watch: "Japan news", topics: ["JAPAN"], then: "buy the yen, sell TM" },

  // Policy & tariffs
  { id: "t31", tag: "Policy & tariffs", thesis: "A court strikes down the Section 301 tariffs", watch: "Tariff news", topics: ["TARIFFS"], then: "buy XRT, buy BBY" },
  { id: "t32", tag: "Policy & tariffs", thesis: "Trump puts a 200% tariff on medicines", watch: "Tariff or health-care news", topics: ["TARIFFS", "HEALTH"], then: "buy LLY, sell NVO" },
  { id: "t33", tag: "Policy & tariffs", thesis: "Trump puts a 25% tariff on smartphones", watch: "Tariff news", topics: ["TARIFFS"], then: "sell AAPL, sell BBY" },
  { id: "t34", tag: "Policy & tariffs", thesis: "Trump raises steel tariffs to 75%", watch: "Tariff news", topics: ["TARIFFS"], then: "buy NUE, buy STLD" },
  { id: "t35", tag: "Policy & tariffs", thesis: "Trump doubles the tariff on Japanese cars", watch: "Tariff news", topics: ["TARIFFS"], then: "sell TM, buy GM" },
  { id: "t36", tag: "Policy & tariffs", thesis: "Trump tariffs every imported chip", watch: "Tariff or chip news", topics: ["TARIFFS", "CHIPS"], then: "buy INTC, sell TSM" },
  { id: "t37", tag: "Policy & tariffs", thesis: "Trump tariffs Mexico at 50%", watch: "Tariff news", topics: ["TARIFFS"], then: "sell EWW, sell the peso" },
  { id: "t38", tag: "Policy & tariffs", thesis: "The new Congress votes down Trump’s tariffs", watch: "Congress or tariff news", topics: ["CONGRESS", "TARIFFS"], then: "buy XRT, sell UUP" },
  { id: "t39", tag: "Policy & tariffs", thesis: "Congress takes back the power to set tariffs", watch: "Congress or tariff news", topics: ["CONGRESS", "TARIFFS"], then: "buy XRT, buy EWC" },
  { id: "t40", tag: "Policy & tariffs", thesis: "The US bans all chip-tool sales to China", watch: "China or chip news", topics: ["CHINA", "CHIPS"], then: "sell AMAT, sell LRCX" },
  { id: "t41", tag: "Policy & tariffs", thesis: "China cuts off rare earths to the US", watch: "China news", topics: ["CHINA"], then: "buy MP, buy USAR" },
  { id: "t42", tag: "Policy & tariffs", thesis: "The US–China truce falls apart", watch: "China news", topics: ["CHINA"], then: "sell FXI, buy MP" },
  { id: "t43", tag: "Policy & tariffs", thesis: "The US and China extend their truce a full year", watch: "China news", topics: ["CHINA"], then: "buy FXI, buy KWEB" },
  { id: "t44", tag: "Policy & tariffs", thesis: "Washington takes a 10% stake in TSMC", watch: "TSMC news", topics: ["TSM"], then: "sell TSM, buy INTC" },
  { id: "t45", tag: "Policy & tariffs", thesis: "The EU hits back with tariffs on US goods", watch: "Europe or tariff news", topics: ["EUROPE", "TARIFFS"], then: "sell HOG, sell BF.B" },
  { id: "t46", tag: "Policy & tariffs", thesis: "The US–Canada trade war ends", watch: "Tariff news", topics: ["TARIFFS"], then: "buy EWC, buy the Canadian dollar" },

  // Central banks & rates
  { id: "t47", tag: "Central banks & rates", thesis: "Kevin Warsh says the Fed is done hiking", watch: "Fed news", topics: ["FED"], then: "buy TLT, buy ITB" },
  { id: "t48", tag: "Central banks & rates", thesis: "The Fed cuts between meetings", watch: "Fed news", topics: ["FED"], then: "buy gold, buy TLT" },
  { id: "t49", tag: "Central banks & rates", thesis: "The Fed cuts by a full point at once", watch: "Fed news", topics: ["FED"], then: "buy TLT, buy gold" },
  { id: "t50", tag: "Central banks & rates", thesis: "The Fed takes rates back to 5%", watch: "Fed news", topics: ["FED"], then: "sell ITB, buy UUP" },
  { id: "t51", tag: "Central banks & rates", thesis: "US inflation tops 5%", watch: "CPI report", topics: ["INFLATION"], then: "sell TLT, buy TIP" },
  { id: "t52", tag: "Central banks & rates", thesis: "Inflation falls back below 3%", watch: "CPI report", topics: ["INFLATION"], then: "buy TLT, buy IWM" },
  { id: "t53", tag: "Central banks & rates", thesis: "The 10-year yield tops 6%", watch: "Bond market news", topics: ["BONDS"], then: "sell ITB, sell IWM" },
  { id: "t54", tag: "Central banks & rates", thesis: "The 10-year yield falls below 3.5%", watch: "Bond market news", topics: ["BONDS"], then: "buy ITB, buy VNQ" },
  { id: "t55", tag: "Central banks & rates", thesis: "The 30-year yield tops 7%", watch: "Bond market news", topics: ["BONDS"], then: "sell TLT, buy UUP" },
  { id: "t56", tag: "Central banks & rates", thesis: "S&P cuts America’s rating to AA", watch: "Bond market news", topics: ["BONDS"], then: "buy gold, sell TLT" },
  { id: "t57", tag: "Central banks & rates", thesis: "A Treasury auction fails", watch: "Bond market news", topics: ["BONDS"], then: "sell TLT, buy gold" },
  { id: "t58", tag: "Central banks & rates", thesis: "A top-20 US bank fails", watch: "Bank news", topics: ["BANKS"], then: "sell KRE, buy TLT" },
  { id: "t59", tag: "Central banks & rates", thesis: "Mortgage rates fall below 5%", watch: "Housing news", topics: ["HOUSING"], then: "buy RKT, buy Z" },
  { id: "t60", tag: "Central banks & rates", thesis: "Mortgage rates top 9%", watch: "Housing news", topics: ["HOUSING"], then: "sell ITB, sell RKT" },
  { id: "t61", tag: "Central banks & rates", thesis: "US home prices fall 10% in a year", watch: "Housing news", topics: ["HOUSING"], then: "sell ITB, sell DHI" },
  { id: "t62", tag: "Central banks & rates", thesis: "The US sheds 200,000 jobs in a month", watch: "Jobs report", topics: ["JOBS"], then: "buy TLT, sell XLY" },
  { id: "t63", tag: "Central banks & rates", thesis: "Unemployment hits 5.5%", watch: "Jobs report", topics: ["JOBS"], then: "buy gold, sell IWM" },
  { id: "t64", tag: "Central banks & rates", thesis: "Unemployment falls below 3.5%", watch: "Jobs report", topics: ["JOBS"], then: "sell TLT, buy IWM" },
  { id: "t65", tag: "Central banks & rates", thesis: "The Bank of Japan hikes to 2%", watch: "Japan news", topics: ["JAPAN"], then: "buy the yen, buy MUFG" },
  { id: "t66", tag: "Central banks & rates", thesis: "The yen strengthens past 120 per dollar", watch: "Japan news", topics: ["JAPAN"], then: "buy the yen, sell TM" },
  { id: "t67", tag: "Central banks & rates", thesis: "The ECB hikes by half a point", watch: "Europe news", topics: ["EUROPE"], then: "buy the euro, sell Bunds" },
  { id: "t68", tag: "Central banks & rates", thesis: "The ECB cuts rates to zero", watch: "Europe news", topics: ["EUROPE"], then: "sell the euro, buy Bunds" },
  { id: "t69", tag: "Central banks & rates", thesis: "The Bank of England cuts by half a point", watch: "Europe news", topics: ["EUROPE"], then: "sell the pound, buy EWU" },
  { id: "t70", tag: "Central banks & rates", thesis: "China cuts rates by half a point", watch: "China news", topics: ["CHINA"], then: "buy FXI, buy copper" },

  // AI & chips
  { id: "t71", tag: "AI & chips", thesis: "TSMC lifts its capex above $70 billion", watch: "TSMC news", topics: ["TSM"], then: "buy ASML, buy AMAT" },
  { id: "t72", tag: "AI & chips", thesis: "TSMC makes 2nm chips in Arizona", watch: "TSMC news", topics: ["TSM"], then: "buy TSM, buy AMAT" },
  { id: "t73", tag: "AI & chips", thesis: "SoftBank cuts its OpenAI funding", watch: "OpenAI news", topics: ["OPENAI"], then: "sell SoftBank, sell ORCL" },
  { id: "t74", tag: "AI & chips", thesis: "OpenAI buys a chipmaker", watch: "OpenAI news", topics: ["OPENAI"], then: "sell AVGO, buy MSFT" },
  { id: "t75", tag: "AI & chips", thesis: "OpenAI turns a profit", watch: "OpenAI news", topics: ["OPENAI"], then: "buy MSFT, buy SoftBank" },
  { id: "t76", tag: "AI & chips", thesis: "OpenAI releases GPT-7", watch: "OpenAI news", topics: ["OPENAI"], then: "buy MSFT, sell GOOGL" },
  { id: "t77", tag: "AI & chips", thesis: "OpenAI raises at a $2 trillion valuation", watch: "OpenAI news", topics: ["OPENAI"], then: "buy MSFT, buy SoftBank" },
  { id: "t78", tag: "AI & chips", thesis: "Microsoft and OpenAI split up", watch: "Microsoft or OpenAI news", topics: ["MSFT", "OPENAI"], then: "sell MSFT" },
  { id: "t79", tag: "AI & chips", thesis: "Microsoft drops OpenAI from Copilot", watch: "Microsoft or OpenAI news", topics: ["MSFT", "OPENAI"], then: "sell MSFT, buy GOOGL" },
  { id: "t80", tag: "AI & chips", thesis: "Every AI chip export needs a license", watch: "Chip news", topics: ["CHIPS"], then: "sell NVDA, sell AMD" },
  { id: "t81", tag: "AI & chips", thesis: "ASML ships EUV machines to China", watch: "China or chip news", topics: ["CHINA", "CHIPS"], then: "buy ASML, sell AMAT" },
  { id: "t82", tag: "AI & chips", thesis: "Hock Tan steps down at Broadcom", watch: "Chip news", topics: ["CHIPS"], then: "sell AVGO" },
  { id: "t83", tag: "AI & chips", thesis: "Meta’s open model beats GPT-6", watch: "Meta news", topics: ["META"], then: "buy META, sell MSFT" },
  { id: "t84", tag: "AI & chips", thesis: "Nvidia hits a $7 trillion value", watch: "Nvidia news", topics: ["NVDA"], then: "buy SMH" },
  { id: "t85", tag: "AI & chips", thesis: "Nvidia pays a $1 quarterly dividend", watch: "Nvidia news", topics: ["NVDA"], then: "buy NVDA" },
  { id: "t86", tag: "AI & chips", thesis: "AMD passes Nvidia in data-center sales", watch: "AMD or Nvidia news", topics: ["AMD", "NVDA"], then: "buy AMD, sell NVDA" },
  { id: "t87", tag: "AI & chips", thesis: "Lisa Su steps down at AMD", watch: "AMD news", topics: ["AMD"], then: "sell AMD" },
  { id: "t88", tag: "AI & chips", thesis: "Congress pauses new AI data centers", watch: "Congress or AI news", topics: ["CONGRESS", "AI"], then: "sell VRT, sell CEG" },
  { id: "t89", tag: "AI & chips", thesis: "AI data centers use 10% of US power", watch: "Power or AI news", topics: ["POWER", "AI"], then: "buy VST, buy CEG" },

  // Big tech
  { id: "t90", tag: "Big tech", thesis: "SpaceX joins the S&P 500", watch: "SpaceX news", topics: ["SPCX"], then: "buy SPCX" },
  { id: "t91", tag: "Big tech", thesis: "Elon Musk steps down as SpaceX CEO", watch: "SpaceX news", topics: ["SPCX"], then: "sell SPCX" },
  { id: "t92", tag: "Big tech", thesis: "Waymo goes public", watch: "Google news", topics: ["GOOGL"], then: "buy GOOGL, sell UBER" },
  { id: "t93", tag: "Big tech", thesis: "Google spins off YouTube", watch: "Google news", topics: ["GOOGL"], then: "buy GOOGL" },
  { id: "t94", tag: "Big tech", thesis: "Google loses default search on the iPhone", watch: "Google or Apple news", topics: ["GOOGL", "AAPL"], then: "sell GOOGL, sell AAPL" },
  { id: "t95", tag: "Big tech", thesis: "A court orders Google to sell Chrome", watch: "Google news", topics: ["GOOGL"], then: "sell GOOGL" },
  { id: "t96", tag: "Big tech", thesis: "Sundar Pichai steps down at Google", watch: "Google news", topics: ["GOOGL"], then: "sell GOOGL" },
  { id: "t97", tag: "Big tech", thesis: "Apple halves its App Store fee everywhere", watch: "Apple news", topics: ["AAPL"], then: "sell AAPL, buy SPOT" },
  { id: "t98", tag: "Big tech", thesis: "The EU fines Meta 10% of its revenue", watch: "Meta or Europe news", topics: ["META", "EUROPE"], then: "sell META" },
  { id: "t99", tag: "Big tech", thesis: "Mark Zuckerberg steps down at Meta", watch: "Meta news", topics: ["META"], then: "sell META" },
  { id: "t100", tag: "Big tech", thesis: "Microsoft writes down its OpenAI stake", watch: "Microsoft or OpenAI news", topics: ["MSFT", "OPENAI"], then: "sell MSFT, buy GOOGL" },
  { id: "t101", tag: "Big tech", thesis: "Satya Nadella steps down at Microsoft", watch: "Microsoft news", topics: ["MSFT"], then: "sell MSFT" },
  { id: "t102", tag: "Big tech", thesis: "Jeff Bezos returns as Amazon CEO", watch: "Amazon news", topics: ["AMZN"], then: "buy AMZN" },
  { id: "t103", tag: "Big tech", thesis: "Amazon raises the price of Prime", watch: "Amazon news", topics: ["AMZN"], then: "buy AMZN" },
  { id: "t104", tag: "Big tech", thesis: "Amazon spins off AWS", watch: "Amazon news", topics: ["AMZN"], then: "buy AMZN" },
  { id: "t105", tag: "Big tech", thesis: "Amazon Leo signs up a million customers", watch: "Amazon or space news", topics: ["AMZN", "SPACE"], then: "buy AMZN, sell SPCX" },
  { id: "t106", tag: "Big tech", thesis: "Blue Origin files to go public", watch: "Space news", topics: ["SPACE"], then: "buy RKLB, buy UFO" },
  { id: "t107", tag: "Big tech", thesis: "Netflix makes a $50 billion deal", watch: "Netflix news", topics: ["NFLX"], then: "sell NFLX" },
  { id: "t108", tag: "Big tech", thesis: "Netflix wins NFL Sunday games", watch: "Netflix or sports news", topics: ["NFLX", "SPORTS"], then: "buy NFLX, sell DIS" },
  { id: "t109", tag: "Big tech", thesis: "The EU shuts X down in Europe", watch: "SpaceX or Europe news", topics: ["SPCX", "EUROPE"], then: "sell SPCX" },
  { id: "t110", tag: "Big tech", thesis: "Tesla runs robotaxis in New York City", watch: "Tesla news", topics: ["TSLA"], then: "buy TSLA, sell UBER" },
  { id: "t111", tag: "Big tech", thesis: "Tesla sells Optimus robots to the public", watch: "Tesla news", topics: ["TSLA"], then: "buy TSLA" },

  // Energy & commodities
  { id: "t112", tag: "Energy & commodities", thesis: "US gas tops $5 a gallon", watch: "Oil news", topics: ["OIL"], then: "buy VLO, sell XRT" },
  { id: "t113", tag: "Energy & commodities", thesis: "US gas falls below $2.50 a gallon", watch: "Oil news", topics: ["OIL"], then: "buy XRT, buy DAL" },
  { id: "t114", tag: "Energy & commodities", thesis: "Diesel tops $7 a gallon", watch: "Oil news", topics: ["OIL"], then: "buy VLO, sell UPS" },
  { id: "t115", tag: "Energy & commodities", thesis: "Brent drops below $50", watch: "Oil news", topics: ["OIL"], then: "sell XOM, buy UAL" },
  { id: "t116", tag: "Energy & commodities", thesis: "US oil output drops below 12 million a day", watch: "Oil news", topics: ["OIL"], then: "buy Brent, sell XOP" },
  { id: "t117", tag: "Energy & commodities", thesis: "Exxon makes a $60 billion shale bid", watch: "Oil news", topics: ["OIL"], then: "buy XOP, sell XOM" },
  { id: "t118", tag: "Energy & commodities", thesis: "Natural gas tops $12", watch: "Natural gas news", topics: ["GAS"], then: "buy EQT, buy LNG" },
  { id: "t119", tag: "Energy & commodities", thesis: "Natural gas falls below $2", watch: "Natural gas news", topics: ["GAS"], then: "sell EQT" },
  { id: "t120", tag: "Energy & commodities", thesis: "Gold hits $6,000 an ounce", watch: "Gold news", topics: ["GOLD"], then: "buy GDX, buy NEM" },
  { id: "t121", tag: "Energy & commodities", thesis: "Gold falls below $3,000", watch: "Gold news", topics: ["GOLD"], then: "sell GDX" },
  { id: "t122", tag: "Energy & commodities", thesis: "China launches a $1 trillion stimulus", watch: "China news", topics: ["CHINA"], then: "buy copper, buy BHP" },
  { id: "t123", tag: "Energy & commodities", thesis: "Copper tops $20,000 a ton", watch: "Metals news", topics: ["METALS"], then: "buy FCX, buy SCCO" },
  { id: "t124", tag: "Energy & commodities", thesis: "Silver falls below $30", watch: "Metals news", topics: ["METALS"], then: "sell SLV, sell PAAS" },
  { id: "t125", tag: "Energy & commodities", thesis: "Uranium tops $200 a pound", watch: "Metals news", topics: ["METALS"], then: "buy CCJ, buy URA" },
  { id: "t126", tag: "Energy & commodities", thesis: "Iron ore falls below $80", watch: "Metals news", topics: ["METALS"], then: "sell BHP, sell RIO" },
  { id: "t127", tag: "Energy & commodities", thesis: "Arabica tops $6 a pound", watch: "Crop news", topics: ["CROPS"], then: "buy coffee futures, sell SBUX" },
  { id: "t128", tag: "Energy & commodities", thesis: "Cocoa falls below $2,500 a ton", watch: "Crop news", topics: ["CROPS"], then: "buy HSY, buy MDLZ" },
  { id: "t129", tag: "Energy & commodities", thesis: "Wheat tops $10 a bushel", watch: "Crop news", topics: ["CROPS"], then: "buy wheat futures, sell GIS" },

  // Geopolitics
  { id: "t130", tag: "Geopolitics", thesis: "The US lifts its blockade of Iran’s ports", watch: "Iran news", topics: ["IRAN"], then: "sell Brent, buy FRO" },
  { id: "t131", tag: "Geopolitics", thesis: "Iran ships out its enriched uranium", watch: "Iran news", topics: ["IRAN"], then: "sell Brent, sell gold" },
  { id: "t132", tag: "Geopolitics", thesis: "Russian gas flows to Europe again", watch: "Russia or gas news", topics: ["RUSSIA", "GAS"], then: "sell TTF gas, buy BASF" },
  { id: "t133", tag: "Geopolitics", thesis: "Trump visits Moscow", watch: "Russia–Ukraine news", topics: ["RUSSIA"], then: "buy VGK, sell gold" },
  { id: "t134", tag: "Geopolitics", thesis: "Ukraine joins the EU", watch: "Russia or Europe news", topics: ["RUSSIA", "EUROPE"], then: "buy VGK, buy the euro" },
  { id: "t135", tag: "Geopolitics", thesis: "The EU launches €500 billion defense bonds", watch: "Europe news", topics: ["EUROPE"], then: "buy Rheinmetall, buy the euro" },
  { id: "t136", tag: "Geopolitics", thesis: "Trump pulls the US out of NATO", watch: "Europe news", topics: ["EUROPE"], then: "buy Rheinmetall, sell the euro" },
  { id: "t137", tag: "Geopolitics", thesis: "Greenland votes for independence", watch: "Election news", topics: ["ELECTION"], then: "buy MP, buy CRML" },
  { id: "t138", tag: "Geopolitics", thesis: "Red Sea shipping returns to normal", watch: "Shipping news", topics: ["SHIPPING"], then: "sell ZIM, sell Maersk" },
  { id: "t139", tag: "Geopolitics", thesis: "The US delists Chinese stocks", watch: "China news", topics: ["CHINA"], then: "sell BABA, sell PDD" },
  { id: "t140", tag: "Geopolitics", thesis: "The US sanctions China’s big banks", watch: "China news", topics: ["CHINA"], then: "sell FXI, buy gold" },
  { id: "t141", tag: "Geopolitics", thesis: "China lets the yuan fall past 8 per dollar", watch: "China news", topics: ["CHINA"], then: "sell FXI, buy UUP" },
  { id: "t142", tag: "Geopolitics", thesis: "China and Japan cut diplomatic ties", watch: "China or Japan news", topics: ["CHINA", "JAPAN"], then: "sell EWJ, sell FXI" },
  { id: "t143", tag: "Geopolitics", thesis: "China and India sign a border treaty", watch: "China news", topics: ["CHINA"], then: "buy INDA, buy FXI" },

  // Crypto
  { id: "t144", tag: "Crypto", thesis: "The CLARITY Act becomes law", watch: "Crypto news", topics: ["CRYPTO"], then: "buy COIN, buy HOOD" },
  { id: "t145", tag: "Crypto", thesis: "Bitcoin falls below $30,000", watch: "Bitcoin news", topics: ["BTC"], then: "sell MSTR, sell COIN" },
  { id: "t146", tag: "Crypto", thesis: "Bitcoin passes gold in value", watch: "Bitcoin news", topics: ["BTC"], then: "buy BTC, sell GLD" },
  { id: "t147", tag: "Crypto", thesis: "Vanguard launches its own bitcoin fund", watch: "Bitcoin news", topics: ["BTC"], then: "buy BTC, buy COIN" },
  { id: "t148", tag: "Crypto", thesis: "Bitcoin ETFs take in $5 billion in a week", watch: "Bitcoin news", topics: ["BTC"], then: "buy BTC, buy MSTR" },
  { id: "t149", tag: "Crypto", thesis: "A G7 country buys bitcoin", watch: "Bitcoin news", topics: ["BTC"], then: "buy BTC, buy MARA" },
  { id: "t150", tag: "Crypto", thesis: "Strategy buys 50,000 bitcoin in a week", watch: "Bitcoin news", topics: ["BTC"], then: "buy BTC, buy MSTR" },
  { id: "t151", tag: "Crypto", thesis: "Satoshi’s coins move", watch: "Bitcoin news", topics: ["BTC"], then: "sell BTC" },
  { id: "t152", tag: "Crypto", thesis: "Japan approves spot bitcoin ETFs", watch: "Bitcoin or Japan news", topics: ["BTC", "JAPAN"], then: "buy BTC, buy Metaplanet" },
  { id: "t153", tag: "Crypto", thesis: "Ether passes bitcoin in value", watch: "Crypto news", topics: ["CRYPTO"], then: "buy ETH, sell BTC" },
  { id: "t154", tag: "Crypto", thesis: "Ether falls below $1,000", watch: "Crypto news", topics: ["CRYPTO"], then: "sell ETH, sell BMNR" },
  { id: "t155", tag: "Crypto", thesis: "Ether climbs back above $4,000", watch: "Crypto news", topics: ["CRYPTO"], then: "buy ETH, buy BMNR" },
  { id: "t156", tag: "Crypto", thesis: "Stablecoins top $500 billion", watch: "Crypto news", topics: ["CRYPTO"], then: "buy CRCL, buy COIN" },
  { id: "t157", tag: "Crypto", thesis: "USDC passes Tether", watch: "Crypto news", topics: ["CRYPTO"], then: "buy CRCL" },
  { id: "t158", tag: "Crypto", thesis: "Tether goes public", watch: "Crypto news", topics: ["CRYPTO"], then: "buy COIN, sell CRCL" },
  { id: "t159", tag: "Crypto", thesis: "X turns on Dogecoin payments", watch: "SpaceX or crypto news", topics: ["SPCX", "CRYPTO"], then: "buy DOGE" },
  { id: "t160", tag: "Crypto", thesis: "Coinbase joins the Dow", watch: "Crypto news", topics: ["CRYPTO"], then: "buy COIN" },
  { id: "t161", tag: "Crypto", thesis: "Robinhood sells tokenized stocks to Americans", watch: "Crypto news", topics: ["CRYPTO"], then: "buy HOOD" },

  // Earnings & deals
  { id: "t162", tag: "Earnings & deals", thesis: "Azure grows faster than 45%", watch: "Microsoft news", topics: ["MSFT"], then: "buy MSFT, buy NVDA" },
  { id: "t163", tag: "Earnings & deals", thesis: "AWS grows faster than 35%", watch: "Amazon news", topics: ["AMZN"], then: "buy AMZN" },
  { id: "t164", tag: "Earnings & deals", thesis: "Amazon’s capex tops $250 billion", watch: "Amazon news", topics: ["AMZN"], then: "buy NVDA, sell AMZN" },
  { id: "t165", tag: "Earnings & deals", thesis: "Tesla’s car margins top 20%", watch: "Tesla news", topics: ["TSLA"], then: "buy TSLA" },
  { id: "t166", tag: "Earnings & deals", thesis: "Tesla’s deliveries fall a third year", watch: "Tesla news", topics: ["TSLA"], then: "sell TSLA" },
  { id: "t167", tag: "Earnings & deals", thesis: "Nvidia guides above $150 billion a quarter", watch: "Nvidia news", topics: ["NVDA"], then: "buy NVDA, buy SMH" },
  { id: "t168", tag: "Earnings & deals", thesis: "Apple announces a $200 billion buyback", watch: "Apple news", topics: ["AAPL"], then: "buy AAPL" },
  { id: "t169", tag: "Earnings & deals", thesis: "Apple’s sales fall in a holiday quarter", watch: "Apple news", topics: ["AAPL"], then: "sell AAPL" },
  { id: "t170", tag: "Earnings & deals", thesis: "Meta’s revenue grows 40% in a quarter", watch: "Meta news", topics: ["META"], then: "buy META, buy TTD" },
  { id: "t171", tag: "Earnings & deals", thesis: "Netflix tops 400 million members", watch: "Netflix news", topics: ["NFLX"], then: "buy NFLX" },
  { id: "t172", tag: "Earnings & deals", thesis: "Intel spins off its foundry", watch: "Intel news", topics: ["INTC"], then: "buy INTC" },
  { id: "t173", tag: "Earnings & deals", thesis: "Intel’s foundry turns a profit", watch: "Intel news", topics: ["INTC"], then: "buy INTC, buy ASML" },
  { id: "t174", tag: "Earnings & deals", thesis: "Intel’s revenue tops $70 billion", watch: "Intel news", topics: ["INTC"], then: "buy INTC" },
  { id: "t175", tag: "Earnings & deals", thesis: "Shell agrees to buy BP", watch: "Oil news", topics: ["OIL"], then: "buy BP, sell SHEL" },
  { id: "t176", tag: "Earnings & deals", thesis: "Disney sells ABC", watch: "Media news", topics: ["MEDIA"], then: "buy DIS" },
  { id: "t177", tag: "Earnings & deals", thesis: "Alibaba spins off its cloud unit", watch: "China news", topics: ["CHINA"], then: "buy BABA" },
  { id: "t178", tag: "Earnings & deals", thesis: "GTA VI sells 100 million copies", watch: "Gaming news", topics: ["GAMING"], then: "buy TTWO" },
  { id: "t179", tag: "Earnings & deals", thesis: "Two of the ten biggest US banks merge", watch: "Bank news", topics: ["BANKS"], then: "buy KRE" },
  { id: "t180", tag: "Earnings & deals", thesis: "Starbucks goes private", watch: "Retail news", topics: ["RETAIL"], then: "buy SBUX" },

  // Weather & disasters
  { id: "t181", tag: "Weather & disasters", thesis: "A category 4 hurricane hits the Gulf Coast", watch: "Weather and disaster news", topics: ["WEATHER"], then: "buy gasoline futures, buy HD" },
  { id: "t182", tag: "Weather & disasters", thesis: "A hurricane hits New York City", watch: "Weather and disaster news", topics: ["WEATHER"], then: "sell ALL, buy HD" },
  { id: "t183", tag: "Weather & disasters", thesis: "Lake Mead drops below 1,000 feet", watch: "Weather and disaster news", topics: ["WEATHER"], then: "buy AWK, buy XYL" },
  { id: "t184", tag: "Weather & disasters", thesis: "Death Valley hits 135°F", watch: "Weather and disaster news", topics: ["WEATHER"], then: "buy VST, buy CARR" },
  { id: "t185", tag: "Weather & disasters", thesis: "A volcano grounds Europe’s flights", watch: "Weather and disaster news", topics: ["WEATHER"], then: "sell Lufthansa, sell RYAAY" },
  { id: "t186", tag: "Weather & disasters", thesis: "The Panama Canal closes for a week", watch: "Shipping news", topics: ["SHIPPING"], then: "buy ZIM, buy Maersk" },
  { id: "t187", tag: "Weather & disasters", thesis: "A typhoon shuts Taiwan’s fabs for a week", watch: "TSMC news", topics: ["TSM"], then: "sell TSM, buy MU" },
  { id: "t188", tag: "Weather & disasters", thesis: "A solar storm knocks Starlink offline", watch: "SpaceX or space news", topics: ["SPCX", "SPACE"], then: "sell SPCX, buy VSAT" },

  // Elections & politics
  { id: "t189", tag: "Elections & politics", thesis: "Jordan Bardella wins France’s presidency", watch: "Election news", topics: ["ELECTION"], then: "sell EWQ, sell BNP" },
  { id: "t190", tag: "Elections & politics", thesis: "The UK calls a snap election", watch: "Election news", topics: ["ELECTION"], then: "sell the pound, sell EWU" },
  { id: "t191", tag: "Elections & politics", thesis: "Scotland holds a new independence vote", watch: "Election news", topics: ["ELECTION"], then: "sell the pound, sell EWU" },
  { id: "t192", tag: "Elections & politics", thesis: "Takaichi unveils a ¥40 trillion stimulus", watch: "Japan news", topics: ["JAPAN"], then: "sell JGBs, sell the yen" },
  { id: "t193", tag: "Elections & politics", thesis: "Congress caps card interest at 10%", watch: "Congress or bank news", topics: ["CONGRESS", "BANKS"], then: "sell COF, sell SYF" },
  { id: "t194", tag: "Elections & politics", thesis: "Congress passes one national AI law", watch: "Congress or AI news", topics: ["CONGRESS", "AI"], then: "buy MSFT, buy GOOGL" },
  { id: "t195", tag: "Elections & politics", thesis: "Congress passes a federal privacy law", watch: "Congress news", topics: ["CONGRESS"], then: "sell META, sell TTD" },
  { id: "t196", tag: "Elections & politics", thesis: "Congress legalizes cannabis banking", watch: "Congress news", topics: ["CONGRESS"], then: "buy MSOS, buy TLRY" },
  { id: "t197", tag: "Elections & politics", thesis: "Congress abolishes the debt ceiling", watch: "Congress news", topics: ["CONGRESS"], then: "buy TLT" },
  { id: "t198", tag: "Elections & politics", thesis: "Congress bans sports-betting ads on TV", watch: "Congress or sports news", topics: ["CONGRESS", "SPORTS"], then: "sell DKNG, sell FLUT" },
  { id: "t199", tag: "Elections & politics", thesis: "Congress bans sports bets on prediction markets", watch: "Congress or sports news", topics: ["CONGRESS", "SPORTS"], then: "sell HOOD, buy DKNG" },
  { id: "t200", tag: "Elections & politics", thesis: "The EU passes a digital tax on US tech", watch: "Europe news", topics: ["EUROPE"], then: "sell META, sell GOOGL" },
  { id: "t201", tag: "Elections & politics", thesis: "Britain rejoins the EU customs union", watch: "Europe news", topics: ["EUROPE"], then: "buy the pound, buy EWU" },

  // Consumer
  { id: "t202", tag: "Consumer", thesis: "Cyber Monday tops $20 billion", watch: "Retail news", topics: ["RETAIL"], then: "buy AMZN, buy SHOP" },
  { id: "t203", tag: "Consumer", thesis: "Black Friday online tops $15 billion", watch: "Retail news", topics: ["RETAIL"], then: "buy SHOP, buy XRT" },
  { id: "t204", tag: "Consumer", thesis: "Prime Day tops $40 billion", watch: "Retail news", topics: ["RETAIL"], then: "buy AMZN, buy UPS" },
  { id: "t205", tag: "Consumer", thesis: "Walmart passes Amazon in online sales", watch: "Retail news", topics: ["RETAIL"], then: "buy WMT, sell AMZN" },
  { id: "t206", tag: "Consumer", thesis: "Walmart hits a $2 trillion value", watch: "Retail news", topics: ["RETAIL"], then: "buy WMT" },
  { id: "t207", tag: "Consumer", thesis: "Costco raises its membership fee", watch: "Retail news", topics: ["RETAIL"], then: "buy COST" },
  { id: "t208", tag: "Consumer", thesis: "A Big Mac costs $10 in the US", watch: "Retail news", topics: ["RETAIL"], then: "sell MCD" },
  { id: "t209", tag: "Consumer", thesis: "Spotify passes a billion users", watch: "Media news", topics: ["MEDIA"], then: "buy SPOT" },
  { id: "t210", tag: "Consumer", thesis: "The US box office tops $12 billion", watch: "Media news", topics: ["MEDIA"], then: "buy IMAX, buy CNK" },
  { id: "t211", tag: "Consumer", thesis: "Home Depot buys Lowe’s", watch: "Retail news", topics: ["RETAIL"], then: "buy LOW" },
  { id: "t212", tag: "Consumer", thesis: "Amazon drones deliver nationwide", watch: "Amazon news", topics: ["AMZN"], then: "buy AMZN, sell UPS" },
  { id: "t213", tag: "Consumer", thesis: "Switch 2 sales pass 50 million", watch: "Gaming news", topics: ["GAMING"], then: "buy Nintendo" },
  { id: "t214", tag: "Consumer", thesis: "GTA VI comes out on PC", watch: "Gaming news", topics: ["GAMING"], then: "buy TTWO" },
  { id: "t215", tag: "Consumer", thesis: "The Super Bowl streams on Netflix", watch: "Netflix or sports news", topics: ["NFLX", "SPORTS"], then: "buy NFLX, sell FOXA" },
  { id: "t216", tag: "Consumer", thesis: "A big state bans online sports betting", watch: "Sports news", topics: ["SPORTS"], then: "sell DKNG, sell FLUT" },

  // Health & pharma
  { id: "t217", tag: "Health & pharma", thesis: "Novo Nordisk wins back the obesity lead", watch: "Novo or obesity news", topics: ["NVO", "OBESITY"], then: "buy NVO, sell LLY" },
  { id: "t218", tag: "Health & pharma", thesis: "Novo Nordisk gets a takeover bid", watch: "Novo news", topics: ["NVO"], then: "buy NVO" },
  { id: "t219", tag: "Health & pharma", thesis: "Lilly’s Foundayo outsells Wegovy", watch: "Lilly or obesity news", topics: ["LLY", "OBESITY"], then: "buy LLY, sell NVO" },
  { id: "t220", tag: "Health & pharma", thesis: "Lilly is worth $2 trillion", watch: "Lilly news", topics: ["LLY"], then: "buy LLY, buy XLV" },
  { id: "t221", tag: "Health & pharma", thesis: "Lilly passes Apple in value", watch: "Lilly or Apple news", topics: ["LLY", "AAPL"], then: "buy LLY, sell AAPL" },
  { id: "t222", tag: "Health & pharma", thesis: "Pfizer’s monthly obesity shot passes phase 3", watch: "Obesity drug news", topics: ["OBESITY"], then: "buy PFE, sell VKTX" },
  { id: "t223", tag: "Health & pharma", thesis: "The FDA approves Amgen’s MariTide", watch: "Obesity drug news", topics: ["OBESITY"], then: "buy AMGN, sell LLY" },
  { id: "t224", tag: "Health & pharma", thesis: "A generic Ozempic launches in the US", watch: "Obesity drug news", topics: ["OBESITY"], then: "buy TEVA, sell NVO" },
  { id: "t225", tag: "Health & pharma", thesis: "The FDA approves a once-a-year HIV shot", watch: "Health-care news", topics: ["HEALTH"], then: "buy GILD" },
  { id: "t226", tag: "Health & pharma", thesis: "The FDA approves an Alzheimer’s pill", watch: "Health-care news", topics: ["HEALTH"], then: "buy XBI" },
  { id: "t227", tag: "Health & pharma", thesis: "CVS splits off Aetna", watch: "Health-care news", topics: ["HEALTH"], then: "buy CVS" },
  { id: "t228", tag: "Health & pharma", thesis: "UnitedHealth splits off Optum", watch: "Health-care news", topics: ["HEALTH"], then: "buy UNH" },
];

// The last day the news covers: the replay ends here, the year does not.
window.USHKO_ASOF = "Dec 12";

// Real 2026 headlines (Jan 1 to Dec 12). Each wakes the theses that share one of its topics.
window.USHKO_NOISE = [
  { date: "Jan 9", headline: "Supreme Court issues opinions, but no tariff ruling", topics: ["TARIFFS"], pick: true },
  { date: "Jan 9", headline: "Trump calls for a 10% cap on credit card rates", topics: ["BANKS"] },
  { date: "Jan 12", headline: "Apple picks Google’s Gemini to power the new Siri", topics: ["AAPL", "GOOGL"], pick: true },
  { date: "Jan 17", headline: "Trump tariffs eight European countries over Greenland", topics: ["TARIFFS", "EUROPE"], pick: true },
  { date: "Jan 22", headline: "US formally leaves the World Health Organization", topics: ["HEALTH"] },
  { date: "Jan 26", headline: "Gold tops $5,000 an ounce for the first time", topics: ["GOLD"] },
  { date: "Jan 28", headline: "Microsoft slides as Azure growth slows", topics: ["MSFT"] },
  { date: "Jan 29", headline: "Apple reports a record quarter, revenue up 16%", topics: ["AAPL"], pick: true },
  { date: "Jan 30", headline: "Trump picks Kevin Warsh to lead the Fed", topics: ["FED"], pick: true },
  { date: "Feb 4", headline: "Novo Nordisk sinks 17% on a bleak 2026 forecast", topics: ["NVO", "OBESITY"] },
  { date: "Feb 5", headline: "Amazon sinks as it plans $200 billion in AI spending", topics: ["AMZN", "AI"] },
  { date: "Feb 8", headline: "Takaichi wins a landslide in Japan’s snap election", topics: ["JAPAN", "ELECTION"] },
  { date: "Feb 8", headline: "Seahawks beat Patriots 29–13 in Super Bowl LX", topics: ["SPORTS"] },
  { date: "Feb 24", headline: "Meta signs a 6-gigawatt AI chip deal with AMD", topics: ["META", "AMD"], pick: true },
  { date: "Feb 26", headline: "Netflix walks away from its Warner Bros. deal", topics: ["NFLX", "MEDIA"] },
  { date: "Mar 12", headline: "Brent closes above $100 for the first time since 2022", topics: ["OIL"] },
  { date: "Apr 1", headline: "FDA approves Lilly’s weight-loss pill, Foundayo", topics: ["LLY", "OBESITY"] },
  { date: "Apr 8", headline: "Oil plunges as the US and Iran agree a ceasefire", topics: ["OIL", "IRAN"], pick: true },
  { date: "Apr 12", headline: "Orbán concedes defeat in Hungary after 16 years", topics: ["ELECTION"] },
  { date: "Apr 22", headline: "Tesla says Cybercab production has started", topics: ["TSLA"] },
  { date: "May 8", headline: "Report: Apple and Intel reach a chipmaking deal", topics: ["AAPL", "INTC"] },
  { date: "May 13", headline: "Senate confirms Warsh as Fed chair, 54–45", topics: ["FED"] },
  { date: "May 14", headline: "Trump and Xi hold talks in Beijing", topics: ["CHINA"] },
  { date: "May 14", headline: "Senate committee advances the CLARITY Act", topics: ["CRYPTO"] },
  { date: "Jun 1", headline: "Strategy sells bitcoin for the first time since 2022", topics: ["BTC"] },
  { date: "Jun 8", headline: "OpenAI files confidentially for an IPO", topics: ["OPENAI"], pick: true },
  { date: "Jun 12", headline: "SpaceX makes a record Nasdaq debut", topics: ["SPCX"] },
  { date: "Jun 16", headline: "SpaceX agrees to buy Cursor for $60 billion", topics: ["SPCX", "AI"] },
  { date: "Jul 19", headline: "Spain beats Argentina 1–0 to win the World Cup", topics: ["SPORTS"] },
  { date: "Aug 4", headline: "Electronic Arts closes its $55 billion go-private sale", topics: ["GAMING"] },
  { date: "Sep 3", headline: "OpenAI releases GPT-6", topics: ["OPENAI"] },
  { date: "Sep 5", headline: "Witkoff and Kushner meet Putin on ending the war", topics: ["RUSSIA"] },
  { date: "Sep 9", headline: "Brent tops $100 a barrel again", topics: ["OIL"] },
  { date: "Sep 16", headline: "Fed raises rates a quarter point, first hike since 2023", topics: ["FED"] },
  { date: "Sep 24", headline: "Trump hosts Xi at the White House", topics: ["CHINA"] },
  { date: "Sep 28", headline: "SpaceX’s Starship reaches orbit for the first time", topics: ["SPCX", "SPACE"] },
  { date: "Oct 6", headline: "Paramount completes its Warner Bros. takeover", topics: ["MEDIA"] },
  { date: "Oct 20", headline: "Tesla and SpaceX boards set up merger committees", topics: ["TSLA", "SPCX"], pick: true },
  { date: "Oct 25", headline: "Lula wins a fourth term as Brazil’s president", topics: ["ELECTION"] },
  { date: "Oct 28", headline: "Brewers win their first World Series", topics: ["SPORTS"] },
  { date: "Nov 4", headline: "Democrats win control of both houses of Congress", topics: ["CONGRESS", "ELECTION"], pick: true },
  { date: "Nov 12", time: "08:52", headline: "Jensen Huang resigns as Nvidia CEO", topics: ["NVDA"], pick: true },
  { date: "Nov 12", time: "09:30", headline: "Nvidia opens down more than 13% after Huang’s exit", topics: ["NVDA"], pick: true },
  { date: "Nov 17", headline: "Nvidia’s board rejects Huang’s offer to return", topics: ["NVDA"], pick: true },
  { date: "Nov 19", headline: "GTA VI launches with record first-day sales", topics: ["GAMING"] },
  { date: "Nov 20", headline: "Trump says he’d love to see Huang get a second chance", topics: ["NVDA"], pick: true },
  { date: "Nov 25", headline: "Macy’s parade postponed by weather for the first time", topics: ["WEATHER"] },
  { date: "Dec 1", headline: "Cyber Monday sets a record at $15.6 billion", topics: ["RETAIL"] },
  { date: "Dec 2", headline: "MLB locks out players as the labor deal expires", topics: ["SPORTS"] },
  { date: "Dec 4", headline: "US economy sheds 6,000 jobs in November", topics: ["JOBS"] },
  { date: "Dec 9", headline: "Fed raises rates a quarter point to 4%–4.25%", topics: ["FED"], pick: true },
  { date: "Dec 10", headline: "November inflation at 3.7% as gas prices fall", topics: ["INFLATION"] },
];

// The wake-ups three agents acted on. Real events on their real dates (headlines shortened or paraphrased, times
// approximate); takes, orders, verdicts and outcomes are illustrative. A verdict is the first check the design's
// risk engine would fail (Apple: with no AAPL held, a sell opens a short, and shorting is off by default).
window.USHKO_FIRES = [
  { thesis: "t1", label: "Tariffs", date: "Feb 20",
    headline: "Supreme Court strikes down Trump’s emergency tariffs, 6–3", topics: ["TARIFFS"],
    wakes: [
      { date: "Jan 9", headline: "Supreme Court issues opinions, but no tariff ruling", short: "Court: no tariff ruling", take: "Not yet: no ruling today" },
      { date: "Jan 17", headline: "Trump tariffs eight European countries over Greenland", short: "New tariffs over Greenland", take: "Not yet: more tariffs, the case still pending" },
    ],
    take: "Now: the Court struck them down",
    order: "Buy 400 XRT", verdict: "✓ within limits", outcome: "Filled · stop-loss and take-profit resting", rejected: false },
  { thesis: "t2", label: "Apple", date: "Apr 20",
    headline: "Tim Cook to step down as Apple CEO; John Ternus to succeed him", topics: ["AAPL"],
    wakes: [
      { date: "Jan 12", headline: "Apple picks Google’s Gemini to power the new Siri", short: "Apple picks Gemini for Siri", take: "Not yet: a Siri deal, Cook still in charge" },
      { date: "Jan 29", headline: "Apple reports a record quarter, revenue up 16%", short: "Record quarter, up 16%", take: "Not yet: a record quarter under Cook" },
    ],
    take: "Now: Cook is stepping down",
    order: "Sell 150 AAPL", verdict: "✕ shorting not allowed", outcome: "Nothing sent", rejected: true },
  { thesis: "t3", label: "Nvidia", date: "Nov 22", time: "23:27",
    headline: "Trump urges Nvidia’s board to rehire Jensen Huang", topics: ["NVDA"],
    wakes: [
      { date: "Nov 12", time: "09:30", headline: "Nvidia opens down more than 13% after Huang’s exit", short: "NVDA sinks on his exit", take: "Not yet: a sell-off, not a comeback" },
      { date: "Nov 17", headline: "Nvidia’s board rejects Huang’s offer to return", short: "Board rejects his return", take: "Not yet: the board said no" },
      { date: "Nov 20", headline: "Trump says he’d love to see Huang get a second chance", short: "Trump backs a second chance", take: "Not yet: a remark; the board just said no" },
    ],
    take: "Now: sell-off, board’s no, Trump presses",
    order: "Buy 300 NVDA", verdict: "↓ resized to 1% risk: 300 → 120", outcome: "Filled overnight · stop-loss and take-profit resting", rejected: false,
    followup: { date: "Nov 23", time: "08:55", headline: "Nvidia’s board reinstates Jensen Huang as CEO", note: "The agent acted 9½ hours earlier" } },
];
