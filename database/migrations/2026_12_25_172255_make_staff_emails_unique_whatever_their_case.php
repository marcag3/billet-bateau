<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        $this->refuseSharedAddresses();

        DB::statement('UPDATE users SET email = lower(trim(email)) WHERE email <> lower(trim(email))');

        // An accepted invitation proves the address: its link was only sent there.
        DB::statement(<<<'SQL'
            UPDATE users SET email_verified_at = program_invitations.accepted_at
            FROM program_invitations
            WHERE users.email_verified_at IS NULL
                AND program_invitations.accepted_at IS NOT NULL
                AND lower(trim(program_invitations.email)) = users.email
            SQL);

        Schema::table('users', function (Blueprint $table): void {
            $table->dropUnique(['email']);
        });
        DB::statement('CREATE UNIQUE INDEX users_email_lower_unique ON users (lower(email))');
    }

    public function down(): void
    {
        DB::statement('DROP INDEX users_email_lower_unique');
        Schema::table('users', function (Blueprint $table): void {
            $table->unique('email');
        });
    }

    /**
     * Which account keeps the address is a decision for a person.
     */
    private function refuseSharedAddresses(): void
    {
        $shared = DB::table('users')
            ->selectRaw("string_agg(id, ' and ' ORDER BY id) AS ids")
            ->groupByRaw('lower(trim(email))')
            ->havingRaw('count(*) > 1')
            ->pluck('ids');

        if ($shared->isNotEmpty()) {
            throw new RuntimeException(
                'Some accounts have the same email address, apart from the capitals. Change or delete one of each, then migrate again. Ids in the users table: '
                .$shared->implode('; ').'.',
            );
        }
    }
};
