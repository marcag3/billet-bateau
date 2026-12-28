<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * See `App\PowerSync\UploadJournal`.
     */
    public function up(): void
    {
        Schema::create('upload_journal', function (Blueprint $table): void {
            $table->foreignUlid('user_id')->constrained()->cascadeOnDelete();
            $table->string('client_id', 64);
            $table->unsignedBigInteger('op_id');
            $table->char('fingerprint', 64);
            $table->unsignedBigInteger('tx_id')->nullable();
            $table->string('type');
            $table->string('op');
            $table->ulid('row_id');
            // Not `jsonb`, which refuses the character U+0000: a reason may quote what the device sent.
            $table->json('answer')->nullable();
            $table->json('follow_up')->nullable();
            $table->timestampTz('created_at')->useCurrent();

            $table->primary(['user_id', 'client_id', 'op_id', 'fingerprint']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('upload_journal');
    }
};
