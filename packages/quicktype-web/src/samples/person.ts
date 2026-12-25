// Someone in your address book
export interface Person {
	name: string;
	nickname?: string; // What friends call them
	birthday: Date;
	emails: string[];
	favoriteColor: "red" | "green" | "blue";
}
