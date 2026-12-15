'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

/** Sports tables and scoreboards drawn from the state ChatGPT resolves (shapes read from the ChatGPT app's own component sources). */
type State = Record<string, any>;
const str = (value: unknown, fallback = '') => typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;
const list = (value: unknown): any[] => Array.isArray(value) ? value : [];
const logo = (value: unknown) => typeof value === 'string' && /^https?:\/\//.test(value) ? value : '';

const Crest = ({ src }: { src?: unknown }) => logo(src) ? <img src={logo(src)} alt="" loading="lazy" referrerPolicy="no-referrer" style={{ width: 20, height: 20, objectFit: 'contain' }} /> : null;

/** League table: a switch between conferences, then each division with its columns. */
function Standings({ state }: { state: State }) {
  const conferences = list(state.conferences);
  const [id, setId] = useState<string>(state.defaultConferenceId ?? conferences[0]?.id);
  const active = conferences.find(conference => conference.id === id) ?? conferences[0];
  return <span className="cortex-gpt-study">
    {state.title ? <strong>{str(state.title)}</strong> : null}
    {conferences.length > 1 ? <span className="cortex-gpt-study-row" role="tablist">{conferences.map(conference =>
      <button type="button" role="tab" key={conference.id} className="cortex-gpt-control cortex-gpt-chip" aria-selected={conference.id === active?.id} aria-pressed={conference.id === active?.id} onClick={() => setId(conference.id)}>{str(conference.shortName ?? conference.name)}</button>)}</span> : null}
    {list(active?.divisions).map((division, at) => <span key={str(division.id, String(at))} className="cortex-gpt-study">
      {division.show_division_name ? <small>{str(division.name)}</small> : null}
      <table><thead><tr><th>#</th><th>{str(state.teamHeader, 'Team')}</th>{list(division.headers).map((header, index) => <th key={index}>{str(header.text)}</th>)}</tr></thead>
        <tbody>{list(division.teams).map((team, index) => <tr key={str(team.id, String(index))}>
          <td>{str(team.rank)}</td><td><Crest src={team.logo} /> {str(team.name)}</td>{list(team.values).map((value, cell) => <td key={cell}>{str(value?.text ?? value)}</td>)}
        </tr>)}</tbody></table>
    </span>)}
  </span>;
}

function Game({ game }: { game: State }) {
  return <span className="cortex-gpt-study" style={{ padding: '6px 0' }}>
    {game.liveBadge || game.liveLabel ? <small data-result="wrong">{str(game.liveBadge ?? game.liveLabel)} {str(game.liveDetail)}</small> : null}
    {list(game.teams).map((team, at) => <span key={str(team.id ?? team.key, String(at))} className="cortex-gpt-study-row" style={team.winner === false ? { opacity: .6 } : undefined}>
      <span><Crest src={team.logo} /> {team.seed ? <small>{str(team.seed)} </small> : null}{str(team.name)}</span>
      <strong>{team.hasScore === false ? '' : str(team.score)}</strong>
    </span>)}
    <small>{[game.statusText, game.primaryLabel, game.secondaryLabel].map(item => str(item)).filter(Boolean).join(' · ')}</small>
  </span>;
}

/** Schedule or scoreboard: games grouped in rows, two rows first and the rest behind "show more". */
function Scoreboard({ state }: { state: State }) {
  const rows = list(state.rows);
  const [expanded, setExpanded] = useState(!!state.expanded);
  return <span className="cortex-gpt-study">
    {state.title ? <strong>{str(state.title)}</strong> : null}
    {state.season_label ? <small>{str(state.season_label)}</small> : null}
    {(expanded ? rows : rows.slice(0, 2)).map((row, at) => <span key={str(row.key, String(at))} className="cortex-gpt-row">
      {list(row.games).map((entry, index) => entry.game ? <Game key={str(entry.key, String(index))} game={entry.game} /> : null)}
    </span>)}
    {rows.length > 2 ? <button type="button" className="cortex-gpt-control" onClick={() => setExpanded(!expanded)}>{expanded ? str(state.show_less_label, 'Show less') : str(state.show_more_label, 'Show more')}</button> : null}
  </span>;
}

/** Soccer and football fixtures: two sides with score, status and kick-off. */
function Fixtures({ state }: { state: State }) {
  const ui = useTranslations('interfaceLabels');
  const games = list(state.games ?? list(state.boxscores).map(item => item.game ?? item));
  const [expanded, setExpanded] = useState(false);
  const side = (team: State | undefined) => team ? <span className="cortex-gpt-study-row">
    <span><Crest src={team.logo_url ?? team.flag_icon_url} /> {team.flag_emoji ? `${team.flag_emoji} ` : ''}{str(team.name ?? team.alias)}{team.record_label ? <small> {str(team.record_label)}</small> : null}</span>
    <strong>{str(team.score_label)}</strong>
  </span> : null;
  return <span className="cortex-gpt-study">
    {state.title || state.league_name ? <strong>{str(state.title ?? state.league_name)}</strong> : null}
    {state.season_label ? <small>{str(state.season_label)}</small> : null}
    {(expanded ? games : games.slice(0, 4)).map((game, at) => <span key={str(game.id, String(at))} className="cortex-gpt-study" style={{ padding: '6px 0' }}>
      {game.title ? <small>{str(game.title)}</small> : null}
      {side(game.home)}{side(game.away)}
      <small>{[game.status_label, game.compact_scheduled_date_text, game.scheduled_time_text, game.venue].map(item => str(item)).filter(Boolean).join(' · ')}</small>
    </span>)}
    {games.length > 4 ? <button type="button" className="cortex-gpt-control" onClick={() => setExpanded(!expanded)}>{expanded ? ui('showLess') : ui('showValueMore', { value: games.length - 4 })}</button> : null}
  </span>;
}

/** One game's box score: the two teams and points per period. */
function Boxscore({ state }: { state: State }) {
  const game = state.game || {};
  const periods = list(state.scoring_periods);
  return <span className="cortex-gpt-study">
    <small>{[state.live_label, state.quarter_string, state.clock_string, state.date_string, state.time_string].map(item => str(item)).filter(Boolean).join(' · ')}</small>
    {[game.away, game.home].map((team, at) => team ? <span key={at} className="cortex-gpt-study-row"><span><Crest src={team.logo_url} /> {str(team.name ?? team.alias)}</span><strong>{str(team.score_label)}</strong></span> : null)}
    {periods.length ? <table><thead><tr><th /> {periods.map((period, at) => <th key={at}>{str(period.label)}</th>)}</tr></thead>
      <tbody>{(['away', 'home'] as const).map(key => <tr key={key}><td>{str(game[key]?.alias ?? game[key]?.name)}</td>{periods.map((period, at) => <td key={at}>{str(period[`${key}_points`])}</td>)}</tr>)}</tbody></table> : null}
  </span>;
}

/** A flight offer: route, times, duration and price. */
export function FlightCard({ state }: { state: State }) {
  return <span className="cortex-gpt-study">
    <span className="cortex-gpt-study-row"><span><Crest src={state.airline_logo_url} /> {str(state.airline_name)}</span><strong>{str(state.price_label)}</strong></span>
    <strong>{str(state.departure_time_label)} {str(state.departure_airport_code)} → {str(state.arrival_time_label)} {str(state.arrival_airport_code)}</strong>
    <small>{[state.duration_label, state.trip_summary_label, state.operating_airlines_label].map(item => str(item)).filter(Boolean).join(' · ')}</small>
  </span>;
}

/** F1 championship: Drivers / Constructors tabs with ranked rows. */
function F1Standings({ state }: { state: State }) {
  const tabs = list(state.tabs);
  const [id, setId] = useState<string>(state.active_tab_id ?? tabs[0]?.id);
  const [all, setAll] = useState(false);
  const tab = tabs.find(item => item.id === id) ?? tabs[0];
  const rows = list(tab?.rows);
  return <span className="cortex-gpt-study">
    {state.display_title ? <strong>{str(state.display_title)}</strong> : null}
    {state.subtitle ? <small>{str(state.subtitle)}</small> : null}
    {tabs.length > 1 ? <span className="cortex-gpt-study-row" role="tablist">{tabs.map(item => <button type="button" role="tab" key={item.id} className="cortex-gpt-control cortex-gpt-chip" aria-selected={item.id === tab?.id} aria-pressed={item.id === tab?.id} onClick={() => { setId(item.id); setAll(false); }}>{str(item.label)}</button>)}</span> : null}
    {tab ? <table><thead><tr><th>#</th><th>{str(tab.entity_header)}</th>{list(tab.headers).map((header, at) => <th key={at}>{str(header.text)}</th>)}</tr></thead>
      <tbody>{(all ? rows : rows.slice(0, 5)).map((row, at) => <tr key={at}><td>{str(row.rank)}</td><td>{row.flag_emoji ? `${row.flag_emoji} ` : ''}{str(row.name)}{row.subtitle ? <small> {str(row.subtitle)}</small> : null}</td>{list(row.values).map((value, cell) => <td key={cell}>{str(value?.text ?? value)}</td>)}</tr>)}</tbody></table> : null}
    {rows.length > 5 ? <button type="button" className="cortex-gpt-control" onClick={() => setAll(!all)}>{all ? str(state.show_less_label, 'Show less') : str(state.show_more_label, 'Show more')}</button> : null}
  </span>;
}

/** F1 race weekend: pick a race, see its sessions' results and the weekend schedule. */
function F1Races({ state }: { state: State }) {
  const races = list(state.races);
  const [raceId, setRaceId] = useState<string>(state.active_race_id ?? races[0]?.id);
  const race = races.find(item => item.id === raceId) ?? races[0];
  const sessions = list(race?.sessions);
  const [sessionId, setSessionId] = useState<string | undefined>(state.active_session_id);
  const session = sessions.find(item => item.id === sessionId) ?? sessions[0];
  return <span className="cortex-gpt-study">
    {state.display_title ? <strong>{str(state.display_title)}</strong> : null}
    {state.subtitle ? <small>{str(state.subtitle)}</small> : null}
    {races.length > 1 ? <span className="cortex-gpt-study-row">{races.map(item => <button type="button" key={item.id} className="cortex-gpt-control cortex-gpt-chip" aria-pressed={item.id === race?.id} onClick={() => { setRaceId(item.id); setSessionId(undefined); }}>{str(item.label)}</button>)}</span> : null}
    {race ? <small>{[race.track_label, race.date_label, race.status_label].map(item => str(item)).filter(Boolean).join(' · ')}</small> : null}
    {sessions.length > 1 ? <span className="cortex-gpt-study-row">{sessions.map(item => <button type="button" key={item.id} className="cortex-gpt-control cortex-gpt-chip" aria-pressed={item.id === session?.id} onClick={() => setSessionId(item.id)}>{str(item.label ?? item.id)}</button>)}</span> : null}
    {session && list(session.rows).length ? <table><thead><tr><th>#</th><th>{str(state.driver_header, 'Driver')}</th><th>{str(session.stat_header)}</th></tr></thead>
      <tbody>{list(session.rows).slice(0, 10).map((item, at) => <tr key={at}><td>{str(item.rank)}</td><td>{item.flag_emoji ? `${item.flag_emoji} ` : ''}{str(item.name)}{item.subtitle ? <small> {str(item.subtitle)}</small> : null}</td><td>{str(item.stat)}</td></tr>)}</tbody></table> : null}
    {list(race?.schedule_items).map((item, at) => <span key={str(item.id, String(at))} className="cortex-gpt-study-row"><span>{str(item.label)}</span><small>{str(item.time_label)}</small></span>)}
  </span>;
}

/** Short text for a value that may be a string or a small object of labels. */
const flat = (value: unknown): string => {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(flat).filter(Boolean).join(' ');
  if (value && typeof value === 'object') return Object.values(value).filter(item => typeof item === 'string' || typeof item === 'number').join(' ');
  return '';
};

/** A cricket match: teams and scores, status, current batters and bowler, and the result. */
function Cricket({ state }: { state: State }) {
  const sides = [state.home_display, state.away_display].filter(Boolean);
  return <span className="cortex-gpt-study">
    {state.title ? <strong>{str(state.title)}</strong> : null}
    <small>{[state.status_text, state.scheduled_date_text, state.scheduled_time_text, state.venue_text].map(item => str(item)).filter(Boolean).join(' · ')}</small>
    {state.show_scores !== false ? [state.left_display, state.right_display].filter(Boolean).map((score, at) => <strong key={at}>{sides[at]?.name ? `${str(sides[at].name)} ` : ''}{flat(score)}</strong>) : null}
    {state.final_result_text ? <strong data-result="right">{str(state.final_result_text)}</strong> : null}
    {state.innings_break_chase_text ? <small>{str(state.innings_break_chase_text)}</small> : null}
    {list(state.batters_live).map((batter, at) => <span key={at} className="cortex-gpt-study-row"><span>{str(batter.name)}</span><small>{flat(batter.runs ?? batter.score)} {flat(batter.balls)}</small></span>)}
    {state.current_bowler_live ? <small>{flat(state.current_bowler_live)}</small> : null}
    {list(state.current_over_outcomes).length ? <span className="cortex-gpt-row">{list(state.current_over_outcomes).map((ball, at) => <span key={at} className="cortex-gpt-chip">{flat(ball)}</span>)}</span> : null}
    {state.run_rate_summary ? <small>{flat(state.run_rate_summary)}</small> : null}
  </span>;
}

/** Flight search: each offer with price, times, stops and its legs; booking links stay links. */
function Flights({ state }: { state: State }) {
  const ui = useTranslations('interfaceLabels');
  const items = list(state.items);
  const [open, setOpen] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  return <span className="cortex-gpt-study">
    {state.title ? <strong>{str(state.title)}</strong> : null}
    {(all ? items : items.slice(0, 5)).map((item, at) => <span key={str(item.candidate_id) || at} className="cortex-gpt-study" style={{ padding: '6px 0' }}>
      <span className="cortex-gpt-study-row"><span><Crest src={item.logo_url} /> {str(item.airline ?? item.outbound_airline)}</span><strong>{str(item.price)}</strong></span>
      <strong>{flat(item.time_range ?? item.times)} {item.route ? <small>{flat(item.route)}</small> : null}</strong>
      <small>{[item.duration ?? item.outbound_duration, item.stops ?? item.outbound_stops, item.price_caption, item.fare_label].map(flat).filter(Boolean).join(' · ')}</small>
      {list(item.badges).length ? <span className="cortex-gpt-row">{list(item.badges).map((badge, index) => <span key={index} className="cortex-gpt-chip">{flat(badge)}</span>)}</span> : null}
      {list(item.legs).length ? <button type="button" className="cortex-gpt-control" aria-pressed={open === at} onClick={() => setOpen(open === at ? null : at)}>{str(state.labels?.details) || ui('details')}</button> : null}
      {open === at ? list(item.legs).flatMap(leg => list(leg.segments)).map((segment, index) => <small key={index}>{[segment.departure_airport_code, segment.departure_time, '→', segment.arrival_airport_code, segment.arrival_time, segment.airline, segment.flight_number, segment.duration].map(flat).filter(Boolean).join(' ')}</small>) : null}
      {Object.values(item.booking_urls ?? {}).slice(0, 3).map((url, index) => typeof url === 'string' && /^https?:\/\//.test(url) ? <a key={index} href={url} target="_blank" rel="noreferrer noopener">{(item.booking_sites?.[index] && flat(item.booking_sites[index])) || url.replace(/^https?:\/\//, '').split('/')[0]}</a> : null)}
    </span>)}
    {items.length > 5 ? <button type="button" className="cortex-gpt-control" onClick={() => setAll(!all)}>{all ? ui('showLess') : ui('showValueMore', { value: items.length - 5 })}</button> : null}
  </span>;
}

const SPORTS: Record<string, (props: { state: State }) => React.ReactNode> = { Standings, SportsSchedule: Scoreboard, NbaScores: Scoreboard, SoccerGames: Fixtures, FootballGames: Fixtures, NbaBoxscore: Boxscore, FlightCard, CricketSingleMatch: Cricket, FlightResults: Flights, F1StandingsWidgetWithSource: F1Standings, F1RacesWidgetWithSource: F1Races };
const LEAGUES = ['Epl', 'Ipl', 'Mlb', 'Nba', 'Ncaamb', 'Ncaawb', 'Nfl', 'Nhl', 'Wnba'];
for (const league of LEAGUES) { SPORTS[`${league}StandingsWidgetWithSource`] = Standings; SPORTS[`${league}ScheduleWidgetWithSource`] = Scoreboard; }

/** True when ChatGPT resolved this widget's state in a shape drawn here. */
export const isSports = (name: string, data: unknown): boolean => {
  if (!SPORTS[name] || !data || typeof data !== 'object') return false;
  const state = data as State;
  const run = SPORTS[name];
  if (run === Standings) return list(state.conferences).length > 0;
  if (run === Fixtures) return list(state.games ?? state.boxscores).length > 0;
  if (run === Boxscore) return !!state.game;
  if (run === Cricket) return !!state.home_display || !!state.status_text;
  if (run === Flights) return list(state.items).some(item => item && (item.airline || item.outbound_airline || item.price));
  if (run === F1Standings) return list(state.tabs).length > 0;
  if (run === F1Races) return list(state.races).length > 0;
  if (run === FlightCard) return !!state.departure_airport_code;
  return list(state.rows).length > 0;
};

export default function ChatGptSports({ name, data }: { name: string; data: unknown }) {
  const Sports = SPORTS[name];
  return <Sports state={data as State} />;
}
