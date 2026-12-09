import { Button, Input } from "@nextui-org/react";
import { useEffect, useState } from "react";
import { useStore } from "zustand";

import store, { setSeed } from "@/state/Context";

/** Seeds are drawn from this many: enough to never see one twice, short enough to read out. */
const SEEDS = 1_000_000;

/**
 * The planet's seed. A new seed lays out a new planet and starts its
 * history again: typed in and entered (or left), or drawn at random.
 */
export const SeedInput: React.FC = () => {
  const currentSeed = useStore(store, (state) => state.seed);
  const [text, setText] = useState<string>(currentSeed.toString());

  // Whatever sets the seed, the box shows the one in use.
  useEffect(() => setText(currentSeed.toString()), [currentSeed]);

  const apply = () => {
    const parsed = parseInt(text);
    if (Number.isFinite(parsed)) setSeed(parsed);
    else setText(currentSeed.toString());
  };

  const randomize = () => {
    let next = currentSeed;
    while (next === currentSeed) next = Math.floor(Math.random() * SEEDS);
    setSeed(next);
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
      className="flex flex-row gap-2"
    >
      <Input
        className="w-[50%]"
        size="sm"
        type="number"
        aria-label="Seed"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={apply}
      />
      <Button type="button" size="sm" className="w-[50%]" onPress={randomize}>
        Randomize
      </Button>
    </form>
  );
};
