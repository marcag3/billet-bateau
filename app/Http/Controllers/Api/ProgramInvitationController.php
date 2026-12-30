<?php

namespace App\Http\Controllers\Api;

use App\Actions\SendProgramInvitationAction;
use App\Enums\ProgramRole;
use App\Http\Controllers\Controller;
use App\Http\Requests\StoreProgramInvitationRequest;
use App\Models\Program;
use App\Models\ProgramInvitation;
use App\Models\User;
use App\Support\AppLocale;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class ProgramInvitationController extends Controller
{
    public function store(StoreProgramInvitationRequest $request, string $programId): JsonResponse
    {
        $program = Program::query()->findOrFail($programId);

        $this->authorize('addAdmin', $program);

        $email = User::normalizeEmail($request->validated('email'));

        $existingUser = User::query()->where('email', $email)->first();
        if ($existingUser !== null && $program->userCanManage((string) $existingUser->getAuthIdentifier())) {
            throw ValidationException::withMessages([
                'email' => [__('This user is already a member of the program.')],
            ]);
        }

        $locale = AppLocale::normalize($request->validated('locale'));

        $invitation = DB::transaction(function () use ($request, $program, $email, $locale): ProgramInvitation {
            ProgramInvitation::query()
                ->where('program_id', $program->id)
                ->where('email', $email)
                ->pending()
                ->update(['revoked_at' => now()]);

            /** @var ProgramInvitation $created */
            $created = $program->invitations()->create([
                'invited_by_user_id' => (string) $request->user()->getAuthIdentifier(),
                'email' => $email,
                'role' => ProgramRole::Admin->value,
                // Of a token that nobody has: the job creates the one of the link.
                'token_hash' => ProgramInvitation::hashToken(Str::random(64)),
                'expires_at' => now()->addDays(7),
            ]);

            SendProgramInvitationAction::dispatch($created, $locale);

            return $created;
        });

        return response()->json([
            'data' => [
                'id' => $invitation->id,
                'email' => $invitation->email,
                'expires_at' => $invitation->expires_at->toIso8601String(),
            ],
        ], 201);
    }
}
