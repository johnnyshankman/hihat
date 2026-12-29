import { useEffect, useState } from 'react';
import visuallyHidden from '../styles/visuallyHidden';
import { matchesSearch } from '../utils/trackFilters';

/** Long enough not to talk over someone who is still typing. */
const ANNOUNCE_DELAY_MS = 500;

interface SearchStatusProps {
  query: string;
  /** The songs being searched. */
  tracks: Parameters<typeof matchesSearch>[0][];
}

/** Tells screen readers how many songs a search found. */
export default function SearchStatus({ query, tracks }: SearchStatusProps) {
  const [message, setMessage] = useState('');

  useEffect(() => {
    const timeout = setTimeout(() => {
      if (!query) {
        setMessage('');
        return;
      }
      const count = tracks.filter((t) => matchesSearch(t, query)).length;
      setMessage(
        count === 0
          ? 'No songs match your search'
          : `${count.toLocaleString()} ${count === 1 ? 'song' : 'songs'} found`,
      );
    }, ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timeout);
  }, [query, tracks]);

  return (
    <div data-testid="search-status" role="status" style={visuallyHidden}>
      {message}
    </div>
  );
}
