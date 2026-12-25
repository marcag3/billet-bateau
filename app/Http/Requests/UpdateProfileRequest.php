<?php

namespace App\Http\Requests;

use App\Models\ProgramInvitation;
use App\Models\User;
use Closure;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator;

class UpdateProfileRequest extends FormRequest
{
    private const int MAX_EMAIL_CHANGES_PER_HOUR = 5;

    public function authorize(): bool
    {
        return true;
    }

    /**
     * @return array<string, array<int, mixed>>
     */
    public function rules(): array
    {
        $userId = $this->user()?->getAuthIdentifier();

        return [
            'current_password' => ['nullable', 'string'],
            'name' => ['required', 'string', 'max:255'],
            'email' => [
                'required',
                'string',
                'email',
                'max:255',
                Rule::unique('users', 'email')->ignore($userId),
                function (string $attribute, mixed $value, Closure $fail): void {
                    if ($this->changesEmail() && ProgramInvitation::hasPendingInvitationForEmail((string) $value)) {
                        $fail(__('This email address has a pending program invitation.'));
                    }
                },
            ],
        ];
    }

    /**
     * Changing the sign-in email requires the current password, so a hijacked session
     * cannot move the account to an attacker's address. Each request emails an address that may be
     * anyone's, hence the limit.
     *
     * @return array<int, callable(Validator): void>
     */
    public function after(): array
    {
        return [
            function (Validator $validator): void {
                if ($validator->errors()->isNotEmpty() || ! $this->changesEmail()) {
                    return;
                }

                $user = $this->user();

                if ($user === null || ! Hash::check($this->string('current_password')->toString(), $user->password)) {
                    $validator->errors()->add('current_password', __('The provided password is incorrect.'));

                    return;
                }

                if (! RateLimiter::attempt('email-change|'.$user->getKey(), self::MAX_EMAIL_CHANGES_PER_HOUR, static fn (): bool => true, 3600)) {
                    $validator->errors()->add('email', __('Too many requests. Please try again later.'));
                }
            },
        ];
    }

    public function changesEmail(): bool
    {
        return $this->string('email')->toString() !== $this->user()?->email;
    }

    protected function prepareForValidation(): void
    {
        if (is_string($this->input('email'))) {
            $this->merge(['email' => User::normalizeEmail($this->input('email'))]);
        }
    }
}
