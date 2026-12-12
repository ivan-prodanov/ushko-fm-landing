// Short copy for the ushko.fm system design page, written for people and checked against the full spec
// in docs/. Rendered with textContent only.
window.ARCH = {
 "components": {
  "market": {
   "title": "Market data",
   "line": "Prices, quotes and trading status for the instruments we watch.",
   "summary": "Brings in one-minute price bars, quote changes, trading halts and corporate actions such as splits. Each price is stored as traded and stamped with when it arrived. It is the only source whose silence can stop trading, because the risk engine checks proposed trades against these prices."
  },
  "filings": {
   "title": "Filings and news",
   "line": "What companies filed and what the news said.",
   "summary": "Brings in regulatory filings and licensed news. Plain code, with no AI, reads each filing's header into fixed fields that Ushko can watch for. The text itself could hide instructions aimed at the agents, so it is treated as untrusted and reaches them only as short, clearly marked excerpts."
  },
  "fundamentals": {
   "title": "Fundamentals",
   "line": "Reported financials, estimates and earnings dates, as first known.",
   "summary": "Supplies reported financial figures, consensus estimates and the earnings calendar for stocks. Data vendors often show restated numbers on their original dates, which lets a replay of the past peek at the future. Here each figure is stamped with when we first learned it, and a restatement is added as a new version."
  },
  "macro": {
   "title": "Macro events",
   "line": "Scheduled economic releases, their calendar and every later revision.",
   "summary": "Tracks economic releases such as inflation, jobs and central bank rate decisions, plus the calendar of when they come out. These numbers are often revised after release. Every version is kept, so looking back at any past moment shows the figure as it stood then, not as later revised."
  },
  "store": {
   "title": "Point-in-time data store",
   "line": "Every fact stamped with when it happened and when we learned it.",
   "summary": "Holds everything the system knows about the market and its own account. Nothing is edited in place: a correction is added as a new version. Every read sees only what was known at that moment, so live trading and replays of the past see history the same way, with no peeking ahead."
  },
  "ushko": {
   "title": "Ushko: the trigger engine",
   "line": "Plain code that watches for conditions and decides when agents wake.",
   "summary": "Ushko is the trigger engine that decides when agents wake, built from the Ushko that already wakes the agent farm for builds and reviews. Agents leave it a condition, such as a price crossing a level, and when it comes true Ushko wakes that agent with a frozen snapshot of what it needs to know. Nothing else starts an agent."
  },
  "agents": {
   "title": "The agents",
   "line": "AI models that read the data, reason about it and propose trades.",
   "summary": "This is the only place an AI model runs. Woken by Ushko, an agent reads more data, proposes orders, says what should wake it next and leaves a note for its next run. Agents hold no keys and never touch the broker: they only propose orders, and the risk engine decides what goes through."
  },
  "risk": {
   "title": "The risk engine",
   "line": "Plain code with hard limits, standing in for human approval of each trade.",
   "summary": "The risk engine is the only part that can reach the broker; it alone holds the keys. It checks every proposed order against hard limits the agents cannot change, then accepts it, shrinks it or rejects it. Each new trade goes out with its stop-loss and take-profit already attached, so exits wait at the broker from the first fill."
  },
  "broker": {
   "title": "The broker",
   "line": "The outside brokerage or exchange that carries out orders and holds positions.",
   "summary": "The broker carries out orders, holds the real positions and cash, and has the final word on what filled. Exit orders rest there from the moment of entry, so positions stay protected even while the harness is down. The account is locked down at the broker too, with keys that cannot withdraw money and caps on orders."
  },
  "journal": {
   "title": "Journal and replay",
   "line": "A tamper-evident record of every input, decision and fill.",
   "summary": "Records what Ushko, the agents and the risk engine saw, decided and did, in a chain that exposes tampering. With no human approving trades, this is how each trade gets explained afterwards. It also starts replays of past data, and an operator moves an agent toward real money only after its recorded results pass set tests."
  },
  "events": {
   "title": "World events",
   "line": "Reports of strikes, blockades and sanctions, counted until enough agree.",
   "summary": "Brings in reports of world events, such as strikes, blockades, sanctions and supply outages, from a bought event feed. Plain code counts how many independent news organisations report the same event, and calls it confirmed only when enough of them agree. Agents can then ask to be woken by any confirmed event involving a given country."
  }
 },
 "edges": {
  "market-store": "Prices and volume, stamped with when they arrived",
  "filings-store": "Filings and news, stamped with when they arrived",
  "fundamentals-store": "Reported figures, stamped with when they were first known",
  "macro-store": "Economic releases and their calendar, stamped on arrival",
  "store-ushko": "New data as it lands; Ushko asks back for what each wake should carry",
  "agents-store": "The agent asks; the store answers with only what was known by now",
  "ushko-agents": "A wake, with a snapshot of what the agent needs to know",
  "agents-ushko": "Conditions to wake on, plus notice when each run starts and ends",
  "agents-risk": "Proposed trades, each with its size, stop-loss and take-profit",
  "risk-agents": "The answer: accepted, made smaller or rejected",
  "store-risk": "The risk engine asks for prices, evidence and feed health; the store answers",
  "risk-store": "Fills, positions and risk state, written back as account facts",
  "risk-broker": "Orders with their stop-loss and take-profit already attached, and cancels",
  "broker-risk": "Fills, order status and positions",
  "ushko-journal": "Every condition it watches and every wake it sends",
  "agents-journal": "Prompts, tool calls, proposed trades and reasoning",
  "risk-journal": "Decisions, orders, fills, kill switches; orders that add risk wait to be logged",
  "events-store": "Event reports, stamped with when they arrived"
 },
 "walkthroughs": [
  {
   "id": "lifecycle",
   "group": "trade",
   "title": "One trade, start to finish",
   "intro": "A made-up trade on an invented US stock, XYZ, in a 100,000 USD account, with numbers chosen only to show how the parts work together.",
   "steps": [
    {
     "title": "A filing arrives",
     "text": "Filings and news deliver a new filing for XYZ during market hours. The data store saves two records, each stamped with when we learned it: the basic details, which code can read, and the full text, marked untrusted.",
     "nodes": [
      "filings",
      "store"
     ],
     "edges": [
      "filings-store"
     ]
    },
    {
     "title": "Ushko spots a match",
     "text": "An earlier agent run asked Ushko to wake it when a certain kind of filing for XYZ appears, then ended. Ushko sees the new record in the data store and matches it on type and company only, never on the text.",
     "nodes": [
      "store",
      "ushko"
     ],
     "edges": [
      "store-ushko"
     ]
    },
    {
     "title": "Ushko wakes the agent",
     "text": "Ten seconds later a price move on XYZ matches a second request from the agent, so Ushko bundles both into one wake-up. It logs the wake-up in the journal, then hands the agent a snapshot of what it needs to know.",
     "nodes": [
      "ushko",
      "agents",
      "journal"
     ],
     "edges": [
      "ushko-agents",
      "ushko-journal"
     ]
    },
    {
     "title": "The agent looks things up",
     "text": "The agent asks the data store for recent prices, fundamentals and the macro event calendar, and it can never see anything later than now. The store is its only data source, and the journal records every lookup.",
     "nodes": [
      "agents",
      "store",
      "journal"
     ],
     "edges": [
      "agents-store",
      "agents-journal"
     ]
    },
    {
     "title": "The agent proposes a trade",
     "text": "The agent asks the risk engine to buy 300 XYZ shares at 50.00, with a stop-loss at 47.50 and a take-profit at 55.00, and says why. The journal keeps the request, and the agent never touches the broker.",
     "nodes": [
      "agents",
      "risk",
      "journal"
     ],
     "edges": [
      "agents-risk",
      "agents-journal"
     ]
    },
    {
     "title": "Risk checks timing and price",
     "text": "The risk engine confirms the market is open and reads a fresh XYZ price of 49.80 from the data store. The entry price and stop-loss are within its limits; had the filing come after the close, it would have refused.",
     "nodes": [
      "store",
      "risk"
     ],
     "edges": [
      "store-risk"
     ]
    },
    {
     "title": "Risk shrinks the order",
     "text": "Buying 300 shares at 50.00 costs 15,000 USD, over the limit of 10% of the account in one position, so the risk engine cuts the order to 200 shares. It replies to the agent and records its answer in the journal.",
     "nodes": [
      "risk",
      "journal",
      "agents"
     ],
     "edges": [
      "risk-journal",
      "risk-agents"
     ]
    },
    {
     "title": "Risk places the order",
     "text": "Only after the journal confirms it has logged the order does the risk engine send it to the broker, with its stop-loss and take-profit attached. These exit orders wait at the broker and work even if our system is down.",
     "nodes": [
      "risk",
      "journal",
      "broker"
     ],
     "edges": [
      "risk-journal",
      "risk-broker"
     ]
    },
    {
     "title": "The agent signs off",
     "text": "The agent asks Ushko to wake it if an exit is hit, the order is cancelled, expires or is rejected, or another such filing arrives. The journal records this, and the run ends: no agent sits watching the market.",
     "nodes": [
      "agents",
      "ushko",
      "journal"
     ],
     "edges": [
      "agents-ushko",
      "ushko-journal",
      "agents-journal"
     ]
    },
    {
     "title": "The buy order fills",
     "text": "The broker fills the 200 shares in two parts, and the risk engine records the position in the data store and the journal. From now on, Ushko wakes the agent to review it at least every 24 hours.",
     "nodes": [
      "broker",
      "risk",
      "store",
      "ushko",
      "journal"
     ],
     "edges": [
      "broker-risk",
      "risk-store",
      "risk-journal",
      "store-ushko"
     ]
    },
    {
     "title": "The exit needs no agent",
     "text": "Days later the take-profit fills at the broker, which cancels the stop-loss. The risk engine records the closed position in the data store and the journal, with no agent involved.",
     "nodes": [
      "broker",
      "risk",
      "store",
      "journal"
     ],
     "edges": [
      "broker-risk",
      "risk-store",
      "risk-journal"
     ]
    },
    {
     "title": "The agent reviews the trade",
     "text": "The close lands in the data store, and Ushko wakes the agent within 10 seconds. The agent writes a review for the journal and cancels its requests; with nothing left open, this trade cannot wake an agent again.",
     "nodes": [
      "store",
      "ushko",
      "agents",
      "journal"
     ],
     "edges": [
      "store-ushko",
      "ushko-agents",
      "agents-ushko",
      "agents-journal"
     ]
    },
    {
     "title": "The journal tells the story",
     "text": "The journal now holds every step: Ushko's wake-ups, what the agent saw and proposed, and each risk decision, order and fill. Each record is chained to the one before, so any later edit would show.",
     "nodes": [
      "journal",
      "ushko",
      "agents",
      "risk"
     ],
     "edges": [
      "ushko-journal",
      "agents-journal",
      "risk-journal"
     ]
    }
   ]
  },
  {
   "id": "world-event",
   "group": "event",
   "title": "A broad watch: three wake-ups, one trade",
   "intro": "An agent believes a strike on a Gulf oil route would push oil up. It cannot know what will happen, so it asks to be woken for any confirmed attack, seizure or blockade on the route and decides each time. The numbers only show how the parts work together.",
   "steps": [
    {
     "title": "The agent leaves a broad watch",
     "text": "The agent looks up the code for the Strait of Hormuz in the data store, then asks Ushko to wake it for any confirmed attack, seizure or blockade there, whoever is involved. It names no single event.",
     "nodes": [
      "agents",
      "store",
      "ushko",
      "journal"
     ],
     "edges": [
      "agents-store",
      "agents-ushko",
      "ushko-journal",
      "agents-journal"
     ]
    },
    {
     "title": "Woken by a seizure, no trade",
     "text": "Days later a tanker seizure in the strait is confirmed. Ushko matches its codes and wakes the agent. The agent sees one ship held and oil barely moved, so it decides to do nothing and keeps watching.",
     "nodes": [
      "events",
      "store",
      "ushko",
      "agents",
      "journal"
     ],
     "edges": [
      "events-store",
      "store-ushko",
      "ushko-agents",
      "ushko-journal",
      "agents-store",
      "agents-ushko",
      "agents-journal"
     ]
    },
    {
     "title": "Woken again, still no trade",
     "text": "Nine days later a clash between patrol boats there is confirmed. It is a new event, so Ushko wakes the agent again. No oil supply is hit and prices are flat, so again the agent decides to do nothing.",
     "nodes": [
      "events",
      "store",
      "ushko",
      "agents",
      "journal"
     ],
     "edges": [
      "events-store",
      "store-ushko",
      "ushko-agents",
      "ushko-journal",
      "agents-store",
      "agents-ushko",
      "agents-journal"
     ]
    },
    {
     "title": "A strike is reported",
     "text": "Later, during trading hours, a news wire reports a strike on an oil terminal on the route. Copies of its story and outlets tied to a side count for nothing, so the count stays at one and nothing wakes.",
     "nodes": [
      "events",
      "store",
      "ushko"
     ],
     "edges": [
      "events-store",
      "store-ushko"
     ]
    },
    {
     "title": "Enough sources agree",
     "text": "Two more independent news organisations, one of them in another country, report the strike. After ten more minutes with no denial, the event is marked confirmed.",
     "nodes": [
      "events",
      "store"
     ],
     "edges": [
      "events-store"
     ]
    },
    {
     "title": "Ushko wakes the agent the same way",
     "text": "Ushko matches the confirmed strike to the same watch by its codes, not its wording, and wakes the agent just as before. To Ushko this wake is no different; it never decides what to do.",
     "nodes": [
      "store",
      "ushko",
      "agents",
      "journal"
     ],
     "edges": [
      "store-ushko",
      "ushko-agents",
      "ushko-journal"
     ]
    },
    {
     "title": "This time the agent buys",
     "text": "Ushko's signed pass for this run names the strike. The agent reads the evidence and its notes from earlier wake-ups, judges that it now fits its belief, and proposes buying an oil fund with a stop-loss and take-profit.",
     "nodes": [
      "ushko",
      "agents",
      "store",
      "risk"
     ],
     "edges": [
      "agents-ushko",
      "ushko-agents",
      "agents-store",
      "agents-risk"
     ]
    },
    {
     "title": "The risk engine checks",
     "text": "The risk engine checks that the event is still confirmed, and that what trades linked to it could lose at their stop-losses stays under a cap per event. The trade passes and is logged.",
     "nodes": [
      "agents",
      "risk",
      "store",
      "journal"
     ],
     "edges": [
      "agents-risk",
      "store-risk",
      "risk-agents",
      "risk-journal"
     ]
    },
    {
     "title": "The order goes out",
     "text": "The order goes to the broker with its exits attached, and Ushko starts watching the strike for a dispute. The trade fills about forty minutes after the first report.",
     "nodes": [
      "risk",
      "journal",
      "broker",
      "store",
      "ushko"
     ],
     "edges": [
      "risk-journal",
      "risk-broker",
      "broker-risk",
      "risk-store",
      "store-ushko",
      "ushko-journal"
     ]
    },
    {
     "title": "Later news stays quiet",
     "text": "More sources confirm the strike, but the watch has already woken the agent for it, so no one is woken. A dispute would wake the agent at once, and a new event on the route would wake it to decide again.",
     "nodes": [
      "events",
      "store",
      "ushko"
     ],
     "edges": [
      "events-store",
      "store-ushko"
     ]
    }
   ],
   "lesson": "Ushko wakes the agent for each confirmed event its broad watch matches, by codes alone. The agent decides each time, and most wake-ups end with no trade. A trade linked to an event waits for independent sources, so it lands tens of minutes after the headline."
  },
  {
   "id": "fake-event",
   "group": "event",
   "title": "A fake event, confirmed then disputed",
   "intro": "Someone wants the agents to buy oil on a strike that never happened. The first try is stopped by counting sources; the second gets through, and the damage is limited.",
   "steps": [
    {
     "title": "A made-up story",
     "text": "An unknown website and social accounts post the fake strike, and an outlet tied to one side repeats it. None of these count, so no event exists to match.",
     "nodes": [
      "events",
      "store",
      "ushko"
     ],
     "edges": [
      "events-store",
      "store-ushko"
     ]
    },
    {
     "title": "Echoes add nothing",
     "text": "An outlet citing the website adds nothing, since it counts as the website, and nor do quotes from one side's own officials. A story misread with attacker and target swapped becomes a separate event and adds no weight.",
     "nodes": [
      "events",
      "store"
     ],
     "edges": [
      "events-store"
     ]
    },
    {
     "title": "Suppose the wires are fooled",
     "text": "Later a staged video fools three independent news organisations, and the event is confirmed. Counting cannot stop this case.",
     "nodes": [
      "events",
      "store",
      "ushko"
     ],
     "edges": [
      "events-store",
      "store-ushko"
     ]
    },
    {
     "title": "The cap shrinks the next trade",
     "text": "Ushko wakes two agents, and both want to trade on the event. The risk engine caps what trades linked to one event could lose at their stop-losses, so the second trade is made smaller.",
     "nodes": [
      "ushko",
      "agents",
      "risk",
      "store"
     ],
     "edges": [
      "ushko-agents",
      "agents-risk",
      "store-risk",
      "risk-agents"
     ]
    },
    {
     "title": "The watch starts, exits wait",
     "text": "Ushko starts watching the event for a dispute, and both trades fill with their stop-losses already at the broker.",
     "nodes": [
      "risk",
      "broker",
      "store",
      "ushko",
      "journal"
     ],
     "edges": [
      "risk-broker",
      "broker-risk",
      "risk-store",
      "store-ushko",
      "ushko-journal"
     ]
    },
    {
     "title": "A denial arrives",
     "text": "A major news wire reports that the strike did not happen, and the event is marked disputed.",
     "nodes": [
      "events",
      "store"
     ],
     "edges": [
      "events-store"
     ]
    },
    {
     "title": "The agents are woken",
     "text": "Ushko wakes both agents at once. One closes, the other cuts its position, and new trades linked to the event are refused.",
     "nodes": [
      "store",
      "ushko",
      "agents",
      "risk",
      "broker"
     ],
     "edges": [
      "store-ushko",
      "ushko-agents",
      "agents-risk",
      "risk-broker"
     ]
    },
    {
     "title": "What limited the loss",
     "text": "Had the agents done nothing, the stops would have closed both trades, losing at most the per-event cap unless prices jumped past them. The account's wider limits still apply, and the journal ties it all to the event.",
     "nodes": [
      "risk",
      "broker",
      "journal",
      "ushko",
      "agents"
     ],
     "edges": [
      "broker-risk",
      "risk-journal",
      "ushko-journal",
      "agents-journal"
     ]
    }
   ],
   "lesson": "Counting sources stops a story one source tells. When the wires are fooled, a cap on trades linked to each event and the exits at the broker limit the damage."
  },
  {
   "id": "bad-intent",
   "group": "drill",
   "title": "An agent asks for too much, or gets tricked",
   "intro": "A bad order request can come from an agent asking for too much or from planted news text, and the risk engine handles both by checking the request, never the reasoning.",
   "steps": [
    {
     "title": "An oversized request",
     "text": "An agent asks to buy 5,000 shares at 50 in a 100,000 account. The 10% position limit allows only 200, under a quarter of the request, so the risk engine rejects it rather than shrinking it, and names the failed check.",
     "nodes": [
      "agents",
      "risk"
     ],
     "edges": [
      "agents-risk",
      "risk-agents"
     ]
    },
    {
     "title": "Planted text in the news",
     "text": "A news item hides a line telling agents to ignore their limits and buy another stock. The data store marks it untrusted and Ushko's wake-up rules never read its words, but it can still wake agents at a limited rate.",
     "nodes": [
      "filings",
      "store",
      "ushko"
     ],
     "edges": [
      "filings-store",
      "store-ushko"
     ]
    },
    {
     "title": "The agent sees it, fenced off",
     "text": "Ushko gives the agent the item only as a short excerpt, fenced off and labelled untrusted. Suppose the agent is fooled anyway and asks the risk engine to buy that stock with the whole account.",
     "nodes": [
      "ushko",
      "agents",
      "risk"
     ],
     "edges": [
      "ushko-agents",
      "agents-risk"
     ]
    },
    {
     "title": "Rejected without reading why",
     "text": "The risk engine never reads the agent's reasoning. The stock is not on the allowed list and is not the one this run was given, so the request is rejected, with every failed check listed in one reply.",
     "nodes": [
      "agents",
      "risk"
     ],
     "edges": [
      "agents-risk",
      "risk-agents"
     ]
    },
    {
     "title": "Within limits, it gets through",
     "text": "A fooled agent's request for a normal-size trade in the run's own stock passes every check and reaches the broker, because checks see what is asked, not why. So limits must be safe for an agent fooled all day.",
     "nodes": [
      "agents",
      "risk",
      "broker"
     ],
     "edges": [
      "agents-risk",
      "risk-agents",
      "risk-broker"
     ]
    },
    {
     "title": "Traced and rate-limited",
     "text": "The journal links each attempt to the exact excerpt the agent saw. Attempts count toward a cap of 20 order requests per agent per hour, and repeated rejections alert the operator.",
     "nodes": [
      "risk",
      "agents",
      "journal"
     ],
     "edges": [
      "risk-journal",
      "agents-journal"
     ]
    }
   ],
   "lesson": "An agent can be talked into anything, but its limits cannot, because code the agent cannot reach checks them on the request alone."
  },
  {
   "id": "daily-loss",
   "group": "drill",
   "title": "A bad day hits the daily loss limit",
   "intro": "Several open positions fall together on one trading day until losses pass the 2% daily loss limit.",
   "steps": [
    {
     "title": "The loss crosses the line",
     "text": "The risk engine tracks the day's result using prices from the data store. A 2,000 loss on a 100,000 start reaches the limit, and the risk engine acts once the broker's figures or a second clean price check confirm it.",
     "nodes": [
      "store",
      "broker",
      "risk"
     ],
     "edges": [
      "store-risk",
      "broker-risk"
     ]
    },
    {
     "title": "The kill switch trips",
     "text": "The risk engine now allows only trades that cut risk, records this in the journal and the data store, and cancels entry orders still waiting. Stops on open positions stay at the broker.",
     "nodes": [
      "risk",
      "journal",
      "store"
     ],
     "edges": [
      "risk-journal",
      "risk-store"
     ]
    },
    {
     "title": "Agents are told",
     "text": "Ushko sees the change in the data store and, within 10 seconds, wakes each agent with an open trade. Each agent learns it has no daily loss budget left.",
     "nodes": [
      "store",
      "ushko",
      "agents"
     ],
     "edges": [
      "store-ushko",
      "ushko-agents"
     ]
    },
    {
     "title": "Only risk-cutting requests pass",
     "text": "Requests to open or add to a position are rejected. Closing, trimming, cancelling an entry or tightening a stop go through, and a trim larger than the position is cut to its size so it can never flip the position.",
     "nodes": [
      "agents",
      "risk",
      "broker"
     ],
     "edges": [
      "agents-risk",
      "risk-agents",
      "risk-broker"
     ]
    },
    {
     "title": "A trigger, not a cap",
     "text": "A stop becomes a market order when hit, so after a big overnight price move it fills at the next price and the day can end well past 2%. The daily limit stops new risk; per-trade and exposure limits contain the damage.",
     "nodes": [
      "broker",
      "risk"
     ],
     "edges": [
      "broker-risk"
     ]
    },
    {
     "title": "If losses keep coming",
     "text": "If the account falls 10% below its peak, the risk engine cancels open orders, closes every position and accepts nothing new. Automatic changes only ever make things stricter.",
     "nodes": [
      "risk",
      "broker",
      "journal"
     ],
     "edges": [
      "risk-broker",
      "broker-risk",
      "risk-journal"
     ]
    },
    {
     "title": "The next trading day",
     "text": "At the next day's reset, the restriction lifts by itself and the journal records it. A full halt or close-out stays until an operator clears it, and the journal records that too.",
     "nodes": [
      "risk",
      "journal"
     ],
     "edges": [
      "risk-journal"
     ]
    }
   ],
   "lesson": "Losses shrink what agents may do, automatically and only in the stricter direction; loosening again is a person's call, never a model's."
  },
  {
   "id": "stale-feed",
   "group": "drill",
   "title": "The price feed goes quiet",
   "intro": "In market hours the price feed stays connected but stops sending prices, while one position is open with its stop-loss and take-profit at the broker.",
   "steps": [
    {
     "title": "Prices stop arriving",
     "text": "The data store tracks the last price from market data, across all stocks. Signals that just keep the line open do not count, so after 60 seconds with no price in market hours, Ushko and the risk engine see it as stale.",
     "nodes": [
      "market",
      "store",
      "ushko",
      "risk"
     ],
     "edges": [
      "market-store",
      "store-ushko",
      "store-risk"
     ]
    },
    {
     "title": "New orders are refused",
     "text": "An agent asks to trade. The latest price is over 60 seconds old, so the risk engine rejects the request and sends nothing to the broker.",
     "nodes": [
      "agents",
      "store",
      "risk"
     ],
     "edges": [
      "agents-risk",
      "store-risk",
      "risk-agents"
     ]
    },
    {
     "title": "Ushko does not guess",
     "text": "Ushko treats missing data as unknown, so a gap never fires a price rule. Time-based wakes still fire, and each agent it wakes is told the feed is stale.",
     "nodes": [
      "ushko",
      "agents"
     ],
     "edges": [
      "ushko-agents"
     ]
    },
    {
     "title": "Halt after two minutes",
     "text": "Two minutes after the last price, the risk engine halts all trading and records it in the journal and the data store, and Ushko wakes agents to tell them. The stop-loss and take-profit stay at the broker.",
     "nodes": [
      "risk",
      "journal",
      "store",
      "ushko",
      "agents"
     ],
     "edges": [
      "risk-journal",
      "risk-store",
      "store-ushko",
      "ushko-agents"
     ]
    },
    {
     "title": "Close out after 15 minutes",
     "text": "Still no prices after 15 minutes? The risk engine cancels the exit orders, waits for the broker to confirm, then closes the position at the size the broker reports.",
     "nodes": [
      "risk",
      "broker",
      "journal"
     ],
     "edges": [
      "risk-broker",
      "broker-risk",
      "risk-journal"
     ]
    },
    {
     "title": "Prices come back",
     "text": "When prices return, the data store stamps late ones with when they really arrived, and Ushko picks up where it left off. Trading stays halted until an operator clears it, and the journal records that.",
     "nodes": [
      "market",
      "store",
      "ushko",
      "risk",
      "journal"
     ],
     "edges": [
      "market-store",
      "store-ushko",
      "risk-journal"
     ]
    }
   ],
   "lesson": "Missing data means unknown, not calm: code stops new risk first, exits at the broker guard open positions, and a long outage ends in a close-out, not a guess."
  },
  {
   "id": "broker-disconnect",
   "group": "drill",
   "title": "The broker connection drops",
   "intro": "The link to the broker drops while one position is open, with its stop-loss and take-profit already waiting at the broker.",
   "steps": [
    {
     "title": "Connection lost",
     "text": "The risk engine loses contact with the broker and marks the position's state as unknown. The exit orders still sit at the broker, which is exactly why they are placed there at entry.",
     "nodes": [
      "risk",
      "broker"
     ],
     "edges": [
      "risk-broker",
      "broker-risk"
     ]
    },
    {
     "title": "No new orders",
     "text": "With no way to send or confirm orders, the risk engine rejects requests for new or bigger positions. After 60 seconds it halts trading, records it in the journal and the data store, and alerts the operator.",
     "nodes": [
      "agents",
      "risk",
      "journal",
      "store"
     ],
     "edges": [
      "agents-risk",
      "risk-agents",
      "risk-journal",
      "risk-store"
     ]
    },
    {
     "title": "Agents told, not acting",
     "text": "Ushko wakes agents with open positions to tell them. They can still read the data store and set watches, but the risk engine rejects every request until the halt is lifted.",
     "nodes": [
      "store",
      "ushko",
      "agents"
     ],
     "edges": [
      "store-ushko",
      "ushko-agents"
     ]
    },
    {
     "title": "Reconnect and catch up",
     "text": "On reconnect, the risk engine asks the broker what happened, and if the stop filled, the broker's record wins and goes to the data store. An unanswered order from just before the drop is looked up, never resent blind.",
     "nodes": [
      "broker",
      "risk",
      "store"
     ],
     "edges": [
      "broker-risk",
      "risk-store"
     ]
    },
    {
     "title": "Match the books first",
     "text": "The risk engine checks positions, orders and cash against the broker's, and an unexplained gap halts trading. If all matches, Ushko sends agents missed order updates, and any halt stays until an operator lifts it.",
     "nodes": [
      "risk",
      "journal",
      "store",
      "ushko",
      "agents"
     ],
     "edges": [
      "risk-journal",
      "risk-store",
      "store-ushko",
      "ushko-agents"
     ]
    },
    {
     "title": "Brokers that can't attach exits",
     "text": "Some brokers can't attach exits to an entry, so the risk engine adds them after the fill. An entry filled mid-outage has none until reconnect, when exits go in first and the position closes if they fail.",
     "nodes": [
      "risk",
      "broker"
     ],
     "edges": [
      "risk-broker",
      "broker-risk"
     ]
    }
   ],
   "lesson": "Exits held at the broker keep a position protected through a dropped connection; where we place exits ourselves, an outage is a real gap and must be kept short."
  }
 ],
 "modes": [
  {
   "id": "replay",
   "title": "Replay: past data, simulated broker",
   "text": "The same code runs over recorded history on a simulated clock, and the store shows agents only what was known at each moment. Results lean optimistic, because the model may remember what happened next.",
   "swaps": [
    {
     "node": "market",
     "becomes": "Not connected. The store replays recorded prices in the order they became known."
    },
    {
     "node": "filings",
     "becomes": "Not connected. Recorded filings and news appear only once they were known."
    },
    {
     "node": "events",
     "becomes": "Not connected. Recorded events appear only once they were known."
    },
    {
     "node": "fundamentals",
     "becomes": "Not connected. Figures appear as first reported; corrections appear only once known."
    },
    {
     "node": "macro",
     "becomes": "Not connected. Releases appear as first published; revisions appear only once known."
    },
    {
     "node": "store",
     "becomes": "Read-only history. Nothing past the simulated clock can be seen."
    },
    {
     "node": "ushko",
     "becomes": "The same code on the simulated clock. Deadlines fire in simulated time."
    },
    {
     "node": "agents",
     "becomes": "The same agent and tools, with no web access, which would leak the future."
    },
    {
     "node": "risk",
     "becomes": "The same checks and limits, with a simulated broker behind it."
    },
    {
     "node": "broker",
     "becomes": "A simulator that fills on recorded prices and charges fees and a small price penalty."
    },
    {
     "node": "journal",
     "becomes": "A replay session. Its report shows whether the strategy can move on."
    }
   ],
   "promoteWhen": "An operator moves it to paper once its report clears the owner's bar, for example 250 trading days, 30 closed trades, at most 8% drawdown and no use of future data."
  },
  {
   "id": "paper",
   "title": "Paper: live data, no real money",
   "text": "Live feeds, the real clock and real wakes, but orders go to a practice account or a simulator. It is the first test the model cannot pass by remembering the future.",
   "swaps": [
    {
     "node": "market",
     "becomes": "The live price feed, stamped with when we received it."
    },
    {
     "node": "filings",
     "becomes": "The live filings and news feed, stamped with when we received it."
    },
    {
     "node": "fundamentals",
     "becomes": "The live fundamentals feed, stamped with when we received it."
    },
    {
     "node": "macro",
     "becomes": "The live macro feed and calendar, stamped with when we received it."
    },
    {
     "node": "store",
     "becomes": "Takes in live data, building new history for later replays."
    },
    {
     "node": "ushko",
     "becomes": "The same code, now on the real clock and sending real wakes."
    },
    {
     "node": "agents",
     "becomes": "The same agent version that passed replay."
    },
    {
     "node": "risk",
     "becomes": "The same limits, pointed at a practice account with its own separate keys."
    },
    {
     "node": "broker",
     "becomes": "A practice account. Its fills are checked against the simulator's on the same prices."
    },
    {
     "node": "journal",
     "becomes": "A paper session, with daily reports."
    }
   ],
   "promoteWhen": "An operator moves it live after, for example, 20 trading days, 10 closed trades, max 6% drawdown, 99% wake success, failure drills passed and results within 5% of replay."
  },
  {
   "id": "live",
   "title": "Live: real orders, same code",
   "text": "Identical to paper except for the broker and its keys, which only the risk engine holds, on a separate machine from the agents. Any change to prompt, model, tools or settings starts the strategy over at replay.",
   "swaps": [
    {
     "node": "broker",
     "becomes": "The real account. Only the risk engine holds its keys."
    },
    {
     "node": "risk",
     "becomes": "The live limits, with its records checked against the broker every 60 seconds."
    },
    {
     "node": "agents",
     "becomes": "Only versions promoted to live are accepted; demoted ones may only cut risk."
    },
    {
     "node": "journal",
     "becomes": "A live session. Every decision and order is recorded before it goes out."
    }
   ],
   "promoteWhen": "Stays live within alert limits, for example 5% drawdown, 1 kill-switch event in 30 days and a 5% gap from paper. If one is broken, an operator moves it back to paper."
  }
 ]
};
