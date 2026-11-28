import { startOfDay, subDays } from 'date-fns';
import { atom, useRecoilState } from 'recoil';

export const QUICK_RANGES = [7, 30, 90] as const;

const searchTextAtom = atom<string>({
  key: 'marketTransactions_searchString',
  default: '',
});

/** Null: all stored history. */
const startDateAtom = atom<Date | null>({
  key: 'marketTransactions_startDate',
  default: daysAgo(30),
});

/** Null: up to now, so trades synced while the page is open still show. */
const endDateAtom = atom<Date | null>({
  key: 'marketTransactions_endDate',
  default: null,
});

export function daysAgo(days: number): Date {
  return startOfDay(subDays(new Date(), days - 1));
}

export const useMarketTransactionsStore = () => {
  const [searchText, setSearchText] = useRecoilState(searchTextAtom);
  const [startDate, setStartDate] = useRecoilState(startDateAtom);
  const [endDate, setEndDate] = useRecoilState(endDateAtom);

  return {
    searchText,
    setSearchText,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
  };
};
