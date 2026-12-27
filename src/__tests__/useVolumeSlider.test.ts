import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import useVolumeSlider from '../renderer/hooks/useVolumeSlider';

// Lets act() flush renders outside a testing library.
Object.assign(window, { IS_REACT_ACT_ENVIRONMENT: true });

describe('useVolumeSlider', () => {
  it('previews every step of a drag but commits only on release', () => {
    const onPreview = jest.fn();
    const onCommit = jest.fn();
    let slider!: ReturnType<typeof useVolumeSlider>;
    function Harness({ volume }: { volume: number }) {
      slider = useVolumeSlider(volume, onPreview, onCommit);
      return null;
    }
    const root = createRoot(document.createElement('div'));
    const render = (volume: number) =>
      act(() => root.render(createElement(Harness, { volume })));
    render(0.8);

    act(() => slider.onChange({} as Event, 0.6));
    act(() => slider.onChange({} as Event, 0.4));
    // The thumb follows the drag, whatever the saved volume says meanwhile.
    render(0.9);
    expect(slider.value).toBe(0.4);
    expect(onPreview.mock.calls).toEqual([[0.6], [0.4]]);
    expect(onCommit).not.toHaveBeenCalled();

    act(() => slider.onChangeCommitted({} as Event, 0.4));
    render(0.4);
    expect(onCommit.mock.calls).toEqual([[0.4]]);
    expect(slider.value).toBe(0.4);

    // Changes from elsewhere show again once the drag is over.
    render(0.7);
    expect(slider.value).toBe(0.7);
  });
});
