<?php

namespace App\Http\Controllers\Api;

use App\Actions\CreatePublicBookingAction;
use App\Data\Programs\PublicBookingOptionsData;
use App\Data\Programs\PublicBookingStoreData;
use App\Data\Programs\PublicBookingTicketTypeOptionData;
use App\Http\Controllers\Controller;
use App\Models\Booking;
use App\Models\Program;
use App\Support\Trips\PublicTripOptions;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;

class PublicBookingController extends Controller
{
    public function bookingOptions(Program $program): JsonResponse
    {
        $ticketTypeOptions = $program->ticketTypes()
            ->orderBy('title')
            ->get()
            ->map(static fn ($type): PublicBookingTicketTypeOptionData => PublicBookingTicketTypeOptionData::fromModel($type))
            ->all();

        $payload = new PublicBookingOptionsData(
            trips: PublicTripOptions::forProgram($program),
            ticket_types: $ticketTypeOptions,
            booking_questions: collect($program->booking_questions ?? [])
                ->map(static fn ($question): string => trim((string) $question))
                ->filter(static fn (string $question): bool => $question !== '')
                ->values()
                ->all(),
        );

        return response()->json([
            'data' => $payload,
        ]);
    }

    public function store(Program $program, PublicBookingStoreData $data, CreatePublicBookingAction $createPublicBooking): JsonResponse
    {
        $this->authorize('createPublic', [Booking::class, $program]);

        $created = $createPublicBooking->handle($program, $data, Auth::guard('customer')->user());

        return response()->json([
            'data' => $created,
        ], 201);
    }
}
