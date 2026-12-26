import type { Team } from './types.js';

/** Invented teams and players, so nothing here can be mistaken for a real scorecard. */
export const TEAMS: readonly Team[] = [
  {
    name: 'Ranchi Rhinos',
    short: 'RAN',
    players: ['Arjun Mahato', 'Kabir Oraon', 'Dev Sahay', 'Rohan Tirkey', 'Nikhil Bara', 'Vikram Soren', 'Aman Lakra', 'Sahil Kujur', 'Imran Ansari', 'Tarun Hembrom', 'Jatin Minz'],
    bowlers: ['Vikram Soren', 'Aman Lakra', 'Sahil Kujur', 'Imran Ansari', 'Tarun Hembrom', 'Jatin Minz'],
  },
  {
    name: 'Mumbai Monsoons',
    short: 'MUM',
    players: ['Yash Pednekar', 'Aarav Kulkarni', 'Neel Sawant', 'Siddhesh Rane', 'Parth Gokhale', 'Omkar Bhosale', 'Zaid Merchant', 'Harsh Kadam', 'Tejas Naik', 'Faiz Qureshi', 'Soham Patil'],
    bowlers: ['Omkar Bhosale', 'Zaid Merchant', 'Harsh Kadam', 'Tejas Naik', 'Faiz Qureshi', 'Soham Patil'],
  },
  {
    name: 'Bengaluru Bolts',
    short: 'BLR',
    players: ['Karthik Hegde', 'Manoj Gowda', 'Pranav Shetty', 'Rahil Khan', 'Ajay Nayak', 'Varun Bhat', 'Chetan Rao', 'Deepak Kamath', 'Suhas Murthy', 'Naveen Prabhu', 'Lokesh Pai'],
    bowlers: ['Varun Bhat', 'Chetan Rao', 'Deepak Kamath', 'Suhas Murthy', 'Naveen Prabhu', 'Lokesh Pai'],
  },
  {
    name: 'Kolkata Comets',
    short: 'KOL',
    players: ['Sourav Dutta', 'Anirban Ghosh', 'Rishav Sen', 'Debjit Paul', 'Arko Banerjee', 'Subho Mitra', 'Wasim Mondal', 'Joy Chakraborty', 'Prosenjit Das', 'Tanmoy Roy', 'Bikram Saha'],
    bowlers: ['Subho Mitra', 'Wasim Mondal', 'Joy Chakraborty', 'Prosenjit Das', 'Tanmoy Roy', 'Bikram Saha'],
  },
];
