import { render, screen, fireEvent } from '@testing-library/react';
import PatientDashboard from './PatientDashboard';

jest.mock('../hooks/useFreighter', () => ({ useAuth: jest.fn() }));
jest.mock('../hooks/useVaccination', () => ({ useVaccination: jest.fn() }));
jest.mock('../hooks/useConsent', () => ({ useConsent: jest.fn() }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key, options) => {
      if (key === 'patient.title') return 'My Vaccination Records';
      if (key === 'patient.recordCount') {
        const count = options?.count;
        const locale = options?.locale;
        if (locale === 'fr') {
          return count === 1 ? '1 dossier' : `${count} dossiers`;
        }
        return count === 1 ? '1 record' : `${count} records`;
      }
      return key;
    },
  }),
}));

import { useAuth } from '../hooks/useFreighter';
import { useVaccination } from '../hooks/useVaccination';
import { useConsent } from '../hooks/useConsent';

const WALLET = 'G12345678901234567890123456789012345678901234567890123456';

describe('PatientDashboard', () => {
  const mockConnect = jest.fn();
  const mockDisconnect = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    useConsent.mockReturnValue({ consented: null, giveConsent: jest.fn(), loading: false });
    useVaccination.mockReturnValue({ records: [], loading: false, error: null, refetch: jest.fn() });
  });

  describe('when not connected', () => {
    beforeEach(() => {
      useAuth.mockReturnValue({ publicKey: null, connect: mockConnect, disconnect: mockDisconnect });
    });

    it('shows connect wallet prompt', () => {
      render(<PatientDashboard />);
      expect(screen.getByText(/Connect your wallet to view records/i)).toBeInTheDocument();
    });

    it('calls connect when button is clicked', () => {
      render(<PatientDashboard />);
      screen.getByRole('button', { name: /Connect Freighter wallet/i }).click();
      expect(mockConnect).toHaveBeenCalledTimes(1);
    });
  });

  describe('when connected', () => {
    beforeEach(() => {
      useAuth.mockReturnValue({ publicKey: WALLET, connect: mockConnect, disconnect: mockDisconnect });
    });

    it('shows title', () => {
      render(<PatientDashboard />);
      expect(screen.getByText(/My Vaccination Records/i)).toBeInTheDocument();
    });

    it('shows wallet address', () => {
      render(<PatientDashboard />);
      expect(screen.getByText(/Wallet:/i)).toBeInTheDocument();
    });

    it('shows loading skeleton when loading', () => {
      useVaccination.mockReturnValue({ records: [], loading: true, error: null, refetch: jest.fn() });
      render(<PatientDashboard />);
      const styleTag = document.querySelector('style');
      expect(styleTag).not.toBeNull();
      expect(styleTag.textContent).toMatch(/vacciPulse/);
    });

    it('shows empty state when no records', () => {
      render(<PatientDashboard />);
      expect(screen.getByText(/No vaccination records have been issued yet/i)).toBeInTheDocument();
    });

    it('does not show empty state while loading', () => {
      useVaccination.mockReturnValue({ records: [], loading: true, error: null, refetch: jest.fn() });
      render(<PatientDashboard />);
      expect(screen.queryByText(/No vaccination records have been issued yet/i)).not.toBeInTheDocument();
    });

    it('shows plural record count when multiple records exist', () => {
      const records = [
        { token_id: '1', vaccine_name: 'COVID-19', date_administered: '2024-01-15', issuer: 'G123' },
        { token_id: '2', vaccine_name: 'Flu', date_administered: '2023-10-01', issuer: 'G456' },
      ];
      useVaccination.mockReturnValue({ records, loading: false, error: null, refetch: jest.fn() });
      render(<PatientDashboard />);
      expect(screen.getByText(/2 records/i)).toBeInTheDocument();
    });

    it.each([[1, 'Previous', 'Next'], [3, 'Next', 'Previous']])('paginates from page %i', (page, off, on) => {
      const setPage = jest.fn();
      useVaccination.mockReturnValue({ records: [{ token_id: '1', vaccine_name: 'Flu' }], loading: false, error: null, refetch: jest.fn(), page, totalPages: 3, total: 24, setPage });
      render(<PatientDashboard />);
      expect(screen.getByText(`Page ${page} of 3`)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: off })).toBeDisabled();
      screen.getByRole('button', { name: on }).click();
      expect(setPage).toHaveBeenCalledWith(2);
    });

    it('hides pagination when empty', () => {
      render(<PatientDashboard />);
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    });

    it('shows singular record count when exactly one record exists', () => {
      const records = [
        { token_id: '1', vaccine_name: 'COVID-19', date_administered: '2024-01-15', issuer: 'G123' },
      ];
      useVaccination.mockReturnValue({ records, loading: false, error: null, refetch: jest.fn() });
      render(<PatientDashboard />);
      expect(screen.getByText(/^1 record$/i)).toBeInTheDocument();
      expect(screen.queryByText(/1 records/i)).not.toBeInTheDocument();
    });

    it('uses the active locale for record count formatting', () => {
      const records = [
        { token_id: '1', vaccine_name: 'COVID-19', date_administered: '2024-01-15', issuer: 'G123' },
        { token_id: '2', vaccine_name: 'Flu', date_administered: '2023-10-01', issuer: 'G456' },
      ];
      useVaccination.mockReturnValue({ records, loading: false, error: null, refetch: jest.fn() });
      render(<PatientDashboard />);
      const countText = screen.getByText(/records/i).textContent;
      expect(countText).toMatch(/2 records/);
    });

    it('shows error message and retry button on error', () => {
      useVaccination.mockReturnValue({ records: [], loading: false, error: 'Network error', refetch: jest.fn() });
      render(<PatientDashboard />);
      expect(screen.getByText(/Network error/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
    });

    it('calls refetch when retry button is clicked', () => {
      const refetch = jest.fn();
      useVaccination.mockReturnValue({ records: [], loading: false, error: 'Network error', refetch });
      render(<PatientDashboard />);
      fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
      expect(refetch).toHaveBeenCalledTimes(1);
    });

    it('does not show empty state when there is an error', () => {
      useVaccination.mockReturnValue({ records: [], loading: false, error: 'Network error', refetch: jest.fn() });
      render(<PatientDashboard />);
      expect(screen.queryByText(/No vaccination records have been issued yet/i)).not.toBeInTheDocument();
    });

    it('shows partial state when some records fail to load', () => {
      const records = [
        { token_id: '1', vaccine_name: 'COVID-19', date_administered: '2024-01-15', issuer: 'G123' },
      ];
      useVaccination.mockReturnValue({
        records,
        loading: false,
        error: null,
        partial: true,
        refetch: jest.fn(),
      });
      render(<PatientDashboard />);
      expect(screen.getByText(/1 record/i)).toBeInTheDocument();
      expect(screen.getByText(/some records could not be loaded/i)).toBeInTheDocument();
    });

    describe('record history timeline', () => {
      const timelineRecords = [
        {
          token_id: '3',
          vaccine_name: 'Hepatitis B',
          date_administered: '2024-03-10',
          issuer: 'G333',
          status: 'active',
        },
        {
          token_id: '1',
          vaccine_name: 'COVID-19',
          date_administered: '2023-01-05',
          issuer: 'G111',
          status: 'active',
        },
        {
          token_id: '2',
          vaccine_name: 'Flu',
          date_administered: '2023-10-01',
          issuer: 'G222',
          status: 'revoked',
        },
      ];

      it('renders events in stable chronological order', () => {
        useVaccination.mockReturnValue({
          records: timelineRecords,
          loading: false,
          error: null,
          refetch: jest.fn(),
        });
        render(<PatientDashboard />);
        const timeline = screen.getByRole('list', { name: /record history timeline/i });
        const items = Array.from(timeline.querySelectorAll('li'));
        expect(items).toHaveLength(3);
        expect(items[0]).toHaveTextContent(/COVID-19/);
        expect(items[1]).toHaveTextContent(/Flu/);
        expect(items[2]).toHaveTextContent(/Hepatitis B/);
      });

      it('keeps ordering stable regardless of input order', () => {
        const reversed = [...timelineRecords].reverse();
        useVaccination.mockReturnValue({
          records: reversed,
          loading: false,
          error: null,
          refetch: jest.fn(),
        });
        render(<PatientDashboard />);
        const timeline = screen.getByRole('list', { name: /record history timeline/i });
        const items = Array.from(timeline.querySelectorAll('li'));
        expect(items[0]).toHaveTextContent(/COVID-19/);
        expect(items[1]).toHaveTextContent(/Flu/);
        expect(items[2]).toHaveTextContent(/Hepatitis B/);
      });

      it('labels issuer, date, and status accessibly for each event', () => {
        useVaccination.mockReturnValue({
          records: timelineRecords,
          loading: false,
          error: null,
          refetch: jest.fn(),
        });
        render(<PatientDashboard />);
        const timeline = screen.getByRole('list', { name: /record history timeline/i });
        const items = Array.from(timeline.querySelectorAll('li'));
        items.forEach((item) => {
          expect(item).toHaveTextContent(/Issuer:/i);
          expect(item).toHaveTextContent(/Date:/i);
          expect(item).toHaveTextContent(/Status:/i);
        });
        expect(items[0]).toHaveTextContent(/G111/);
        expect(items[0]).toHaveTextContent(/2023-01-05/);
        expect(items[0]).toHaveTextContent(/Active/i);
      });

      it('does not present revoked records as active', () => {
        useVaccination.mockReturnValue({
          records: timelineRecords,
          loading: false,
          error: null,
          refetch: jest.fn(),
        });
        render(<PatientDashboard />);
        const timeline = screen.getByRole('list', { name: /record history timeline/i });
        const items = Array.from(timeline.querySelectorAll('li'));
        const revokedItem = items.find((item) => /Flu/.test(item.textContent));
        expect(revokedItem).toBeDefined();
        expect(revokedItem).toHaveTextContent(/Revoked/i);
        expect(revokedItem).not.toHaveTextContent(/Status:\s*Active/i);
      });

      it('does not present corrected records as active', () => {
        const records = [
          {
            token_id: '4',
            vaccine_name: 'Tetanus',
            date_administered: '2024-02-01',
            issuer: 'G444',
            status: 'corrected',
          },
        ];
        useVaccination.mockReturnValue({
          records,
          loading: false,
          error: null,
          refetch: jest.fn(),
        });
        render(<PatientDashboard />);
        const timeline = screen.getByRole('list', { name: /record history timeline/i });
        const item = timeline.querySelector('li');
        expect(item).toHaveTextContent(/Corrected/i);
        expect(item).not.toHaveTextContent(/Status:\s*Active/i);
      });

      it('does not present missing records as active', () => {
        const records = [
          {
            token_id: '5',
            vaccine_name: 'Measles',
            date_administered: '2024-04-01',
            issuer: 'G555',
            status: 'missing',
          },
        ];
        useVaccination.mockReturnValue({
          records,
          loading: false,
          error: null,
          refetch: jest.fn(),
        });
        render(<PatientDashboard />);
        const timeline = screen.getByRole('list', { name: /record history timeline/i });
        const item = timeline.querySelector('li');
        expect(item).toHaveTextContent(/Missing/i);
        expect(item).not.toHaveTextContent(/Status:\s*Active/i);
      });

      it('handles records without a status as not active', () => {
        const records = [
          {
            token_id: '6',
            vaccine_name: 'Polio',
            date_administered: '2024-05-01',
            issuer: 'G666',
          },
        ];
        useVaccination.mockReturnValue({
          records,
          loading: false,
          error: null,
          refetch: jest.fn(),
        });
        render(<PatientDashboard />);
        const timeline = screen.getByRole('list', { name: /record history timeline/i });
        const item = timeline.querySelector('li');
        expect(item).not.toHaveTextContent(/Status:\s*Active/i);
      });
    });
  });

  describe('when the wallet account changes', () => {
    it('does not show the prior account records after an account change', () => {
      const refetch = jest.fn();
      useAuth.mockReturnValue({ publicKey: WALLET, connect: mockConnect, disconnect: mockDisconnect });
      useVaccination.mockReturnValue({
        records: [{ token_id: '1', vaccine_name: 'COVID-19', date_administered: '2024-01-15', issuer: 'G123' }],
        loading: false,
        error: null,
        refetch,
      });
      const { rerender } = render(<PatientDashboard />);
      expect(screen.getByText(/1 record/i)).toBeInTheDocument();

      const NEW_WALLET = 'G98765432109876543210987654321098765432109876543210987654';
      useAuth.mockReturnValue({ publicKey: NEW_WALLET, connect: mockConnect, disconnect: mockDisconnect });
      useVaccination.mockReturnValue({ records: [], loading: true, error: null, refetch });
      rerender(<PatientDashboard />);

      expect(screen.queryByText(/1 record/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/COVID-19/)).not.toBeInTheDocument();
    });

    it('clears wallet-specific state on disconnect', () => {
      useAuth.mockReturnValue({ publicKey: WALLET, connect: mockConnect, disconnect: mockDisconnect });
      useVaccination.mockReturnValue({
        records: [{ token_id: '1', vaccine_name: 'COVID-19', date_administered: '2024-01-15', issuer: 'G123' }],
        loading: false,
        error: null,
        refetch: jest.fn(),
      });
      const { rerender } = render(<PatientDashboard />);
      expect(screen.getByText(/Wallet:/i)).toBeInTheDocument();

      useAuth.mockReturnValue({ publicKey: null, connect: mockConnect, disconnect: mockDisconnect });
      rerender(<PatientDashboard />);

      expect(screen.queryByText(/Wallet:/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/COVID-19/)).not.toBeInTheDocument();
      expect(screen.getByText(/Connect your wallet to view records/i)).toBeInTheDocument();
    });
  });
});
