import { useEffect, useMemo, useState } from 'react';
import useAxios from 'axios-hooks';
import { CharacterFeeRatesRes, TradeFeeRatesRes, TradeScanRes } from '@internal/shared';
import { ScanRow, parseFloor, parseIskMillions, parsePercent } from './marketHistoryScan';
import { TradeRow, filterTradeRows, tradeRows } from './tradeScan';

const DEFAULT_VOLUME_SHARE_TEXT = '10';
const DEFAULT_MIN_UNITS_TEXT = '1';

export type TradeScanState = {
  feeData: TradeFeeRatesRes | null | undefined;
  scan: TradeScanRes | null | undefined;
  failed: boolean;
  character: CharacterFeeRatesRes | undefined;
  setPickedCharacterId: (characterId: number) => void;
  volumeShareText: string;
  setVolumeShareText: (text: string) => void;
  minMarginText: string;
  setMinMarginText: (text: string) => void;
  minProfitText: string;
  setMinProfitText: (text: string) => void;
  minUnitsText: string;
  setMinUnitsText: (text: string) => void;
  maxDriftText: string;
  setMaxDriftText: (text: string) => void;
  maxSkewText: string;
  setMaxSkewText: (text: string) => void;
  feesKnown: boolean;
  volumeShareValid: boolean;
  /** Candidates priced as trades, after the trade filters. */
  rows: TradeRow[];
};

/**
 * Trade inputs and data for the screener's Trade tab. Nothing is fetched until the tab is first
 * opened. The scan holds only candidates, so `windowRows` needs no liquidity filters.
 */
export function useTradeScan(active: boolean, windowRows: ScanRow[]): TradeScanState {
  const [fees, fetchFees] = useAxios<TradeFeeRatesRes | null>('/trade_fee_rates', { manual: true });
  const [scanState, fetchScan] = useAxios<TradeScanRes | null>('/trade_scan', { manual: true });
  const [requested, setRequested] = useState(false);
  const [pickedCharacterId, setPickedCharacterId] = useState<number | null>(null);
  const [volumeShareText, setVolumeShareText] = useState(DEFAULT_VOLUME_SHARE_TEXT);
  const [minMarginText, setMinMarginText] = useState('');
  const [minProfitText, setMinProfitText] = useState('');
  const [minUnitsText, setMinUnitsText] = useState(DEFAULT_MIN_UNITS_TEXT);
  const [maxDriftText, setMaxDriftText] = useState('');
  const [maxSkewText, setMaxSkewText] = useState('');

  useEffect(() => {
    if (active && !requested) {
      setRequested(true);
      // Errors land in the hook state.
      fetchFees().catch(() => undefined);
      fetchScan().catch(() => undefined);
    }
  }, [active, requested, fetchFees, fetchScan]);

  const feeData = fees.data;
  const scan = scanState.data;
  const characters = feeData?.characters ?? [];
  const character = characters.find((c) => c.characterId === pickedCharacterId) ?? characters[0];
  const buyRates = character?.error === null ? character.buyRates : null;
  const sellRates = character?.error === null ? character.sellRates : null;
  const volumeShare = parsePercent(volumeShareText);

  const allRows = useMemo(
    () => (scan == null || buyRates == null || sellRates == null || volumeShare == null
      ? []
      : tradeRows(windowRows, scan, { buyRates, sellRates, volumeShare })),
    [windowRows, scan, buyRates, sellRates, volumeShare],
  );
  const rows = useMemo(
    () => filterTradeRows(allRows, {
      minMargin: parsePercent(minMarginText),
      minProfitPerDay: parseIskMillions(minProfitText),
      minUnitsPerDay: parseFloor(minUnitsText),
      maxDriftPerDay: parsePercent(maxDriftText),
      maxFlowSkew: parseFloor(maxSkewText),
    }),
    [allRows, minMarginText, minProfitText, minUnitsText, maxDriftText, maxSkewText],
  );

  return {
    feeData,
    scan,
    failed: fees.error != null || scanState.error != null,
    character,
    setPickedCharacterId,
    volumeShareText,
    setVolumeShareText,
    minMarginText,
    setMinMarginText,
    minProfitText,
    setMinProfitText,
    minUnitsText,
    setMinUnitsText,
    maxDriftText,
    setMaxDriftText,
    maxSkewText,
    setMaxSkewText,
    feesKnown: buyRates != null && sellRates != null,
    volumeShareValid: volumeShare != null,
    rows,
  };
}
