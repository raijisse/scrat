import { useState, useEffect, useCallback } from "react";
import "./CoinCelebration.css";

interface Coin {
  id: number;
  left: number;
  delay: number;
  duration: number;
  wobble: number;
}

interface Props {
  trigger: number; // increment to trigger a burst
}

let coinId = 0;

export function CoinCelebration({ trigger }: Props) {
  const [coins, setCoins] = useState<Coin[]>([]);

  const spawnCoins = useCallback(() => {
    const count = 10 + Math.floor(Math.random() * 6); // 10-15 coins
    const newCoins: Coin[] = Array.from({ length: count }, () => ({
      id: ++coinId,
      left: 8 + Math.random() * 84,    // 8%-92% horizontal spread
      delay: Math.random() * 0.5,       // stagger up to 500ms
      duration: 1.5 + Math.random() * 1, // 1.5-2.5s rise time
      wobble: -15 + Math.random() * 30,  // slight horizontal drift
    }));
    setCoins((prev) => [...prev, ...newCoins]);

    setTimeout(() => {
      setCoins((prev) => prev.filter((c) => !newCoins.includes(c)));
    }, 3500);
  }, []);

  useEffect(() => {
    if (trigger > 0) spawnCoins();
  }, [trigger, spawnCoins]);

  if (coins.length === 0) return null;

  return (
    <div className="coin-celebration">
      {coins.map((coin) => (
        <div
          key={coin.id}
          className="coin"
          style={{
            left: `${coin.left}%`,
            animationDelay: `${coin.delay}s`,
            animationDuration: `${coin.duration}s`,
          }}
        >
          <div
            className="coin-disc"
            style={{
              animationDuration: `${0.7 + Math.random() * 0.3}s`,
            }}
          />
        </div>
      ))}
    </div>
  );
}
