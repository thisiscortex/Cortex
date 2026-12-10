import { MapPin } from 'lucide-react';
import MarkdownLink from '../MarkdownLink';

interface Point { id?: unknown; name: string; latitude?: number; longitude?: number; address?: unknown; description?: unknown }
interface Group { title?: unknown; locations?: unknown }

const line = (value: unknown) => typeof value === 'string' ? value : '';
const spot = (point: Point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude)
  ? `${point.latitude},${point.longitude}`
  : encodeURIComponent([point.name, line(point.address)].filter(Boolean).join(', '));

function Place({ point }: { point: Point }) {
  return <span className="cortex-gpt-place">
    <MapPin size={14} aria-hidden="true" />
    <span>
      <MarkdownLink href={`https://www.google.com/maps/search/?api=1&query=${spot(point)}`}>{point.name}</MarkdownLink>
      {line(point.address) || line(point.description) ? <small>{line(point.address) || line(point.description)}</small> : null}
    </span>
  </span>;
}

/** ChatGPT's map widget as a place list (grouped by day when the reply groups it); each row opens the spot in a map. */
export default function ChatGptMap({ data }: { data: unknown }) {
  const record = data && typeof data === 'object' ? data as { title?: unknown; points?: unknown; groups?: unknown; groups_title?: unknown } : {};
  const points = (Array.isArray(record.points) ? record.points : []).filter((point): point is Point =>
    typeof point?.name === 'string' && (Number.isFinite(point.latitude) && Number.isFinite(point.longitude) || !!line(point.address)));
  if (!points.length) return null;
  const byId = new Map(points.map(point => [line(point.id), point]));
  const groups = (Array.isArray(record.groups) ? record.groups as Group[] : []).map(group => ({
    title: line(group?.title),
    places: (Array.isArray(group?.locations) ? group.locations as { point_id?: unknown }[] : []).flatMap(item => byId.get(line(item?.point_id)) || []),
  })).filter(group => group.places.length);
  return <span className="cortex-gpt-map">
    {line(record.title) || line(record.groups_title) ? <strong>{line(record.title) || line(record.groups_title)}</strong> : null}
    {groups.length
      ? groups.map((group, index) => <span key={index} className="cortex-gpt-map-group">
          {group.title ? <em>{group.title}</em> : null}
          {group.places.map((point, at) => <Place key={`${line(point.id)}:${at}`} point={point} />)}
        </span>)
      : points.slice(0, 50).map((point, index) => <Place key={`${spot(point)},${index}`} point={point} />)}
  </span>;
}
