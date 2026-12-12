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
    const parsed = Number(text);
    if (text.trim() && Number.isSafeInteger(parsed)) {
      setSeed(parsed);
      setText(String(parsed));
    } else {
      setText(currentSeed.toString());
    }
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
        className="min-w-0 flex-1"
        classNames={{
          inputWrapper: "bg-dark border border-white/15",
          input: "tabular-nums text-foreground",
        }}
        size="sm"
        type="number"
        aria-label="Seed"
        data-tip="Enter an integer to regenerate this world."
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={apply}
      />
      <Button
        type="button"
        size="sm"
        className="bg-white/10 text-foreground"
        data-tip="Choose a new seed and reset time."
        onPress={randomize}
      >
        Randomize
      </Button>
    </form>
  );
};
