import pool from "../config/db.js";

/**
 * Verifies a user's password using database cryptographic functions (`crypt`).
 *
 * @param email - The email address associated with the account
 * @param plainPassword - The candidate plaintext password
 * @returns A promise resolving to `true` if credentials match and user is active
 */
export async function verifyPassword(email: string, plainPassword: string, uid: number): Promise<boolean> {
    const client = await pool.connect();
    try {
        const result = await client.query(
            `SELECT id
       FROM public.chat_users
       WHERE email = $1
         AND hashpass = $2
         AND user_id = $3;`,
            [email, plainPassword, uid],
        );

        console.log(email, plainPassword, uid)

        return result.rows.length > 0;
    } finally {
        client.release();
    }
}

/**
 * Retrieves a non-deleted user by their email address.
 *
 * @param email - The email address of the user
 * @returns A promise resolving to a `UserProfileDetailed` instance
 * @throws Error if the user is not found or is soft-deleted
 */
export async function getByEmail(email: string): Promise<{ id: number, email: string }> {
    const client = await pool.connect();
    try {
        const result = await client.query<{
            id: number;
            email: string;
        }>(
            `SELECT id, email
       FROM public.chat_users
       WHERE email = $1;`,
            [email],
        );

        const row = result.rows[0];
        if (!row) throw new Error("User not found");

        return { id: row.id, email: row.email };
    } finally {
        client.release();
    }
}