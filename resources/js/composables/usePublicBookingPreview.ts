import { onMounted, ref, watch, type Ref } from 'vue';
import { requestErrorStatus } from '../services/http.client';
import { fetchPublicJson } from '../services/publicApi';
import { describeError } from '../utilities/describe-error';
import { useSentence } from './useSentence';

export type PublicBookingPreview = {
    id: string;
    programName: string;
    productName: string;
    productDescription: string;
    productBannerUrl: string | null;
    boatTypeBannerUrl: string | null;
    departureAt: string;
    timezone: string;
    ticketSummary: string;
    /** Where the program welcomes its guests, empty when staff gave none. */
    address: string;
    mapUrl: string;
    attendanceConfirmed: boolean;
};

export const PUBLIC_BOOKING_TOKEN_LENGTH = 64;

export function toPublicBookingPreview(data: Record<string, unknown>): PublicBookingPreview {
    return {
        id: String(data.id ?? ''),
        programName: String(data.program_name ?? ''),
        productName: String(data.product_name ?? ''),
        productDescription: String(data.product_description ?? ''),
        productBannerUrl: data.product_banner_url != null ? String(data.product_banner_url) : null,
        boatTypeBannerUrl: data.boat_type_banner_url != null ? String(data.boat_type_banner_url) : null,
        departureAt: String(data.departure_at ?? ''),
        timezone: String(data.timezone ?? 'America/Toronto'),
        ticketSummary: String(data.ticket_summary ?? ''),
        address: String(data.address ?? ''),
        mapUrl: String(data.map_url ?? ''),
        attendanceConfirmed: data.attendance_confirmed === true,
    };
}

/**
 * Loads the booking behind an email link. Only reads: mail filters open these links on their own.
 */
export function usePublicBookingPreview(options: {
    token: Ref<string>;
    previewUrl: (token: string) => string;
    reasonToMessage: (reason: string) => string;
    loadFailedMessage: () => string;
}) {
    const loading = ref(true);
    /** The booking may load on another try, unlike one that the server refuses. Kept until the next answer. */
    const isLoadFailed = ref(false);
    const errorMessage = useSentence();
    const preview = ref<PublicBookingPreview | null>(null);

    async function loadPreview(): Promise<void> {
        loading.value = true;
        preview.value = null;

        const token = options.token.value;
        if (token.length !== PUBLIC_BOOKING_TOKEN_LENGTH) {
            isLoadFailed.value = false;
            errorMessage.value = () => options.reasonToMessage('invalid');
            loading.value = false;
            return;
        }

        try {
            const payload = (await fetchPublicJson(options.previewUrl(token))) as {
                valid?: boolean;
                reason?: string;
                data?: Record<string, unknown>;
            };

            isLoadFailed.value = false;
            errorMessage.value = '';
            if (payload.valid !== true) {
                errorMessage.value = () => options.reasonToMessage(String(payload.reason ?? 'invalid'));
                return;
            }

            preview.value = toPublicBookingPreview(payload.data ?? {});
        } catch (error) {
            const isMissing = requestErrorStatus(error) === 404;
            isLoadFailed.value = !isMissing;
            errorMessage.value = () =>
                isMissing ? options.reasonToMessage('invalid') : describeError(error, options.loadFailedMessage());
        } finally {
            loading.value = false;
        }
    }

    onMounted(() => {
        void loadPreview();
    });

    watch(options.token, () => {
        void loadPreview();
    });

    return { loading, isLoadFailed, errorMessage, preview, loadPreview };
}
