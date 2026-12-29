import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Box } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import Marquee from 'react-fast-marquee';

/** Whether text is too long for its box. Put the ref on the text's element. */
export function useOverflow(text: string) {
  const ref = useRef<HTMLSpanElement>(null);
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const measure = () =>
      setOverflows(element.scrollWidth > element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text]);
  return { overflows, ref };
}

interface ScrollingTextProps {
  /** Keep the text still, e.g. while the music is paused. */
  still: boolean;
  text: string;
  textOverflow: { overflows: boolean; ref: RefObject<HTMLSpanElement | null> };
}

/**
 * One line of text. If it's too long it scrolls past once, then rests with an
 * ellipsis, so nothing on screen moves forever.
 */
export default function ScrollingText({
  still,
  text,
  textOverflow: { overflows, ref },
}: ScrollingTextProps) {
  const theme = useTheme();
  const [scrolledText, setScrolledText] = useState<string | null>(null);
  const scrolling = overflows && !still && scrolledText !== text;

  return (
    <Box
      component="span"
      sx={{ display: 'block', overflow: 'hidden', position: 'relative' }}
    >
      <Box
        ref={ref}
        component="span"
        sx={{
          display: 'block',
          // Still there for its width and for screen readers.
          opacity: scrolling ? 0 : 1,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {text}
      </Box>
      {scrolling && (
        <Box
          aria-hidden
          component="span"
          sx={{ display: 'block', inset: 0, position: 'absolute' }}
        >
          <Marquee
            key={text}
            gradient
            gradientColor={theme.palette.background.default}
            gradientWidth={10}
            loop={1}
            onFinish={() => setScrolledText(text)}
            speed={30}
          >
            {text}&nbsp;&nbsp;•&nbsp;&nbsp;
          </Marquee>
        </Box>
      )}
    </Box>
  );
}
