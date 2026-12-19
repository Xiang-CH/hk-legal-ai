"use client";
import Link from "next/link";
import { routes } from "@/lib/routes";

import {
  NavigationMenu,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
} from "./ui/navigation-menu"

export const Navbar = () => {
  return (
    <NavigationMenu className="h-10 max-w-full w-full flex-none justify-between px-4 border-b gap-4 box-border">
      <div className="flex items-center">
        <NavigationMenuList>
          <NavigationMenuItem>
            <NavigationMenuLink className="font-medium text-lg py-1" asChild>
              <Link href={routes.home}>CLIC CHAT</Link>
            </NavigationMenuLink>
          </NavigationMenuItem>
        </NavigationMenuList>
      </div>
    </NavigationMenu>
  );
};
